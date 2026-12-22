import Foundation
import Testing

@testable import Manta

@MainActor
struct DelegationTests {
  let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let personal = Account(provider: .codex, name: "personal")
  let work = Account(provider: .codex, name: "work")

  private func cleanup() { try? FileManager.default.removeItem(at: root) }

  private func makeStore(cli: URL? = nil) throws -> (Store, Bot, Bot) {
    let store = Store(home: root, opensMainChat: true, executable: { _ in cli })
    store.addAccount(personal)
    store.addAccount(work)
    #expect(store.setChatChoice(personal.chatDefault))
    let design = try #require(store.addBot("設計", accountID: work.id, open: false))
    let support = try #require(store.addBot("サポート", accountID: work.id, open: false))
    return (store, design, support)
  }

  @discardableResult
  private func propose(_ store: Store, _ lines: [String], from bot: Bot? = nil) throws -> String {
    let sender = try #require(bot ?? store.mainBot)
    let origin = try store.record(sender.id, "user", "依頼元の文章")
    var turn = Turn(botID: sender.id, jobID: nil, scheduled: nil)
    turn.requestID = origin
    turn.choice = sender.main
    turn.output = (["依頼内容を確認してください。"] + lines.map { turn.prefix + $0 }).joined(separator: "\n")
    store.turns[sender.id] = turn
    store.finish(sender.id, failure: nil)
    return origin
  }

  @Test func onlyMainCanProposeTasksAndOnlyToOtherBotsInThisProfile() throws {
    defer { cleanup() }
    let (store, design, support) = try makeStore()
    let task = #"{"delegate":"\#(design.id)","task":"仕様を書いて"}"#
    try propose(store, [task], from: support)
    #expect(store.pending.isEmpty)
    try propose(store, [
      #"{"delegate":"unknown","task":"外部"}"#,
      #"{"worker":true,"project":"web","task":"競合する依頼"}"#,
      #"{"delegate":"@chat","task":"自分"}"#,
      #"{"delegate":"\#(design.id)","task":"  "}"#,
      #"{"delegate":"\#(design.id)","account":"codex/personal","task":"別の権限"}"#
    ])
    #expect(store.pending.isEmpty)
    let id = try propose(store, [task, #"{"delegate":"\#(support.id)","task":"案内を書いて"}"#])
    #expect(store.pending.map(\.detail) == ["仕様を書いて", "案内を書いて"])
    let item = try #require(store.workItem(WorkItem.key(store.mainBotID, id)))
    #expect(item.approvals.count == 2 && item.status == "承認待ち")
    #expect(item.ownerID == store.mainBotID)
    #expect(item.assigned(to: store.mainBotID)?.approvals.count == 2)
    #expect(item.assigned(to: design.id)?.approvals.count == 1)
    #expect(item.assigned(to: "unknown") == nil)
    #expect(try store.history(design.id).recent(limit: 5).isEmpty)
    for proposal in store.pending { store.answer(proposal, 1) }
    #expect(store.pending.isEmpty && store.turns.isEmpty)
    #expect(store.workItem(item.id)?.status == "見送り")
    #expect(try store.history(support.id).search("案内を書いて").isEmpty)
    #expect(store.messages.last?.requestID == id && store.messages.last?.text.contains("見送り") == true)
  }

  private func fixture() throws -> URL {
    let fm = FileManager.default
    try fm.createDirectory(at: root, withIntermediateDirectories: true)
    let cli = root.appendingPathComponent("fixture")
    try #"""
    #!/bin/sh
    set -eu
    read -r init
    echo '{"id":1,"result":{}}'
    read -r ready
    read -r session
    echo '{"id":2,"result":{"thread":{"id":"temporary"}}}'
    read -r prompt
    echo '{"id":3,"result":{"turn":{"id":"turn"}}}'
    response() {
      printf '{"method":"item/agentMessage/delta","params":{"threadId":"temporary","itemId":"a","delta":"%s"}}\n' "$1"
    }
    confirm() {
      echo '{"method":"item/commandExecution/requestApproval","id":8,"params":{"threadId":"temporary","command":"test","availableDecisions":["accept","decline"]}}'
      read -r decision
    }
    case "$PWD" in
      */tasks/*)
        printf '%s' "$prompt" > worker-prompt
        confirm
        response "検証結果-43"
        ;;
      *)
        case "$prompt" in
          *"Approved task:"*)
            printf '%s\n%s\n%s' "$session" "$CODEX_HOME" "$prompt" > specialist-prompt
            prefix=$(printf '%s' "$prompt" | grep -o 'MANTA\[[A-Z0-9-]*\]' | head -1)
            case "$prompt" in
              *"調査を分担"*) response "確認します。\n$prefix{\\\"worker\\\":true,\\\"task\\\":\\\"専用調査\\\"}" ;;
              *"再委任の試行"*) response "戻します。\n$prefix{\\\"delegate\\\":\\\"@chat\\\",\\\"task\\\":\\\"再帰\\\"}" ;;
              *"空回答"*) : ;;
              *"失敗する依頼"*) echo "private-detail-243" >&2; exit 1 ;;
              *) confirm; response "専門的な回答-52" ;;
            esac
            ;;
          *) printf '%s' "$prompt" > direct-prompt; response "通常の回答です" ;;
        esac
        ;;
    esac
    echo '{"method":"turn/completed","params":{"threadId":"temporary","turn":{"status":"completed"}}}'
    """#.write(to: cli, atomically: true, encoding: .utf8)
    try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: cli.path)
    return cli
  }

  @Test func editsRunInFreshSessionsAlongsideMainChatAndReturnOnceToOriginalOwner() async throws {
    defer { cleanup() }
    let (store, design, support) = try makeStore(cli: fixture())
    let source = store.mainBotID
    try store.saveSharedNote("共通の指針", note: .soul, expecting: "")
    try store.history(source).remember("依頼元だけの記憶", source: nil)
    try store.history(design.id).remember("設計用の記憶", source: nil)
    try store.record(design.id, "user", "設計の別件")
    store.library.sessions[design.id] = "private-session"
    let origin = try propose(store, [
      #"{"delegate":"\#(design.id)","task":"送らない内容"}"#,
      #"{"delegate":"\#(support.id)","task":"案内も準備"}"#
    ])
    let key = WorkItem.key(source, origin)
    let approvals = store.pending
    let designApproval = try #require(approvals.first)
    #expect(store.confirmDelegation(designApproval.id, task: "編集済みの仕様"))
    #expect(!store.confirmDelegation(designApproval.id, task: "二重送信"))
    store.answer(try #require(approvals.last), 0)
    let wait = FlowTests().wait
    try await wait { store.pending.count == 2 || store.turns.isEmpty }
    #expect(store.pending.count == 2 && store.turns.count == 2 && !store.busy)
    let prompt = try String(contentsOf: store.folder(design.id).appendingPathComponent("specialist-prompt"),
                            encoding: .utf8)
    #expect(prompt.contains("編集済みの仕様") && prompt.contains("共通の指針"))
    #expect(prompt.contains("設計用の記憶") && prompt.contains("/codex/work"))
    for secret in ["private-session", "設計の別件", "依頼元だけの記憶", "依頼元の文章", "送らない内容",
                   "案内も準備", "codex/personal"] {
      #expect(!prompt.contains(secret))
    }
    #expect(store.submit(source, "別の質問"))
    try await wait { !store.busy }
    #expect(store.messages.last?.text == "通常の回答です")
    #expect(store.setMainBot(support.id))
    store.answer(try #require(store.pending.first), 0)
    try await wait { store.turns.count == 1 }
    #expect(store.workItem(key)?.receipt?.reportID == nil)
    store.answer(try #require(store.pending.first), 0)
    try await wait { store.turns.isEmpty }
    let item = try #require(store.workItem(key))
    #expect(item.status == "完了" && item.ownerID == source)
    #expect(item.delegations.count == 2)
    #expect(store.library.sessions[design.id] == "private-session")
    #expect(store.library.sessions[support.id] == nil)
    let reports = try store.history(source).search("専門的な回答-52")
    #expect(reports.count == 1 && reports.first?.requestID == origin)
    #expect(reports.first?.id == item.receipt?.reportID)
    #expect(reports.first?.text.contains(design.name) == true)
    #expect(reports.first?.text.contains(support.name) == true)
    #expect(try store.history(support.id).search("依頼元の文章").isEmpty)
    let restored = Store(home: root)
    #expect(restored.mainBotID == support.id)
    #expect(try restored.history(source).search("専門的な回答-52").count == 1)
    #expect(restored.workItem(key)?.status == "完了")
    let search = ResultSearch("編集済みの仕様", items: restored.workItems)
    #expect(try await search.matches(in: restored) == [key])
  }

  @Test func specialistWorkerHasItsOwnApprovalAndTaskFolderAndCanResume() async throws {
    defer { cleanup() }
    let (store, design, _) = try makeStore(cli: fixture())
    let wait = FlowTests().wait
    #expect(store.requestDelegation(to: [design], task: "調査を分担"))
    try await wait { store.turns.isEmpty }
    let proposal = try #require(store.pending.first)
    #expect(proposal.botID == design.id && proposal.proposal?.project == .taskFolder)
    #expect(proposal.proposal?.choice == design.workerChoice)
    let key = try #require(proposal.workID)
    store.answer(proposal, 0)
    try await wait { !store.pending.isEmpty || store.turns.isEmpty }
    let approval = try #require(store.pending.first)
    #expect(store.workItem(key)?.approvals.map(\.id) == [approval.id])
    store.answer(approval, 0)
    try await wait { store.turns.isEmpty }
    let job = try #require(store.library.jobs.first)
    let item = try #require(store.workItem(key))
    let path = try #require(job.path)
    #expect(path.hasSuffix("/tasks/" + job.id))
    #expect(job.status == "完了" && job.delegationID == item.delegations.first?.id)
    #expect(item.status == "完了" && item.delegations.first?.outcome == .completed)
    #expect(store.messages.last?.text.contains("検証結果-43") == true)
    store.navigate(.conversation, botID: design.id)
    store.followUp(job.id, "追加作業")
    try await wait { !store.pending.isEmpty || store.turns.isEmpty }
    store.answer(try #require(store.pending.first), 0)
    try await wait { store.turns.isEmpty }
    #expect(store.library.jobs.first?.path == path && store.jobs.first?.status == "完了")
    #expect(try store.history(store.mainBotID).search("検証結果-43").count == 1)
  }

  @Test func revocationAndRestartCloseUnfinishedRequestsWithoutRunningThem() throws {
    defer { cleanup() }
    let (store, design, support) = try makeStore()
    let origin = try propose(store, [
      #"{"delegate":"\#(design.id)","task":"仕様を確認"}"#,
      #"{"delegate":"\#(support.id)","task":"案内を作成"}"#
    ])
    let stale = try #require(store.pending.first)
    var changed = design
    changed.allowed = []
    changed.main = Choice()
    #expect(store.saveBot(changed))
    #expect(!store.confirmDelegation(stale.id, task: stale.detail))
    #expect(store.pending.count == 1 && store.turns.isEmpty)
    let restored = Store(home: root)
    let item = try #require(restored.workItem(WorkItem.key(store.mainBotID, origin)))
    #expect(item.status == "中断" && item.delegations.map(\.outcome) == [.notStarted, .interrupted])
    #expect(restored.turns.isEmpty && restored.pending.isEmpty && !item.active)
    #expect(restored.messages.last?.requestID == origin)
    let reopened = Store(home: root)
    #expect(reopened.messages.map(\.id) == restored.messages.map(\.id))
    #expect(reopened.messages.map(\.requestID) == restored.messages.map(\.requestID))
    #expect(reopened.messages.map(\.text) == restored.messages.map(\.text))
  }

  @Test func cancellingOneParallelAssignmentDoesNotCancelAnotherForTheSameBot() async throws {
    defer { cleanup() }
    let (store, design, _) = try makeStore(cli: fixture())
    #expect(store.requestDelegation(to: [design], task: "先の設計"))
    #expect(store.requestDelegation(to: [design], task: "あとの設計"))
    let wait = FlowTests().wait
    try await wait { store.pending.count == 2 || store.turns.isEmpty }
    let first = try #require(store.workItems.first { $0.title == "先の設計" })
    let second = try #require(store.workItems.first { $0.title == "あとの設計" })
    let delegation = try #require(first.delegations.first)
    store.stopDelegation(delegation, in: first.id)
    try await wait { store.turns.count == 1 }
    #expect(store.workItem(first.id)?.status == "中断")
    let active = try #require(store.pending.first)
    #expect(active.workID == second.id)
    store.answer(active, 0)
    try await wait { store.turns.isEmpty }
    #expect(store.workItem(second.id)?.status == "完了")
    #expect(store.messages.filter { $0.text.contains("専門的な回答-52") }.count == 1)
  }

  @Test func failuresAndRecursiveProposalsAreReportedWithoutLaunchingExtraWork() async throws {
    defer { cleanup() }
    let (store, design, support) = try makeStore(cli: fixture())
    #expect(store.requestDelegation(to: [design], task: "再委任の試行"))
    #expect(store.requestDelegation(to: [support], task: "失敗する依頼"))
    try await FlowTests().wait { store.turns.isEmpty }
    #expect(store.pending.isEmpty && store.library.jobs.isEmpty)
    let rejected = try #require(store.workItems.first { $0.title == "再委任の試行" })
    #expect(rejected.status == "未実行" && rejected.receipt?.reportID != nil)
    let failed = try #require(store.workItems.first { $0.title == "失敗する依頼" })
    #expect(failed.status == "失敗" && failed.receipt?.reportID != nil)
    #expect(!store.messages.contains { $0.text.contains("MANTA[") || $0.text.contains("private-detail-243") })
    let report = try #require(store.messages.first { $0.id == failed.receipt?.reportID })
    #expect(report.text.contains("担当 Bot") && report.text.contains("確認"))
    let blocked = try #require(store.messages.first { $0.id == rejected.receipt?.reportID })
    #expect(blocked.text.contains("再委任"))
  }

  @Test func standaloneWorkerNeedsNoRegisteredProjectOrGitRepository() async throws {
    defer { cleanup() }
    let (store, _, _) = try makeStore(cli: fixture())
    #expect(!store.requestWork("混在", projectIDs: ["outside", Project.taskFolder.id]))
    #expect(store.requestWork("調査", projectIDs: [Project.taskFolder.id]))
    let wait = FlowTests().wait
    try await wait { !store.pending.isEmpty || store.turns.isEmpty }
    let item = try #require(store.pending.first)
    let job = try #require(store.jobs.first)
    let path = try #require(job.path)
    #expect(job.project.isTaskFolder && path.hasSuffix("/tasks/" + job.id))
    #expect(!FileManager.default.fileExists(atPath: path + "/.git"))
    #expect(!FileManager.default.fileExists(atPath: root.appendingPathComponent("worktrees").path))
    #expect(store.saveBot(try #require(store.mainBot)))
    store.answer(item, 0)
    try await wait { store.turns.isEmpty }
    #expect(store.jobs.first?.status == "完了")
  }

  @Test func partialAssignmentAndReportAreAvailableToResumedMainSession() async throws {
    defer { cleanup() }
    let (store, design, _) = try makeStore(cli: fixture())
    let source = store.mainBotID
    let origin = try propose(store, [
      #"{"delegate":"\#(design.id)","task":"段取りを確認"}"#,
      #"{"delegate":"unknown","task":"未登録の担当"}"#
    ])
    let approval = try #require(store.pending.first)
    store.answer(approval, 0)
    let wait = FlowTests().wait
    try await wait { !store.pending.isEmpty || store.turns.isEmpty }
    store.answer(try #require(store.pending.first), 0)
    try await wait { store.turns.isEmpty }
    let item = try #require(store.workItem(WorkItem.key(source, origin)))
    #expect(item.status == "一部未実行")
    let text = try #require(store.messages.last?.text)
    #expect(text.contains("未実行") && text.contains("専門的な回答-52"))
    store.library.sessions[source] = "main"
    #expect(store.submit(source, "いまの結果を比較して"))
    try await wait { !store.busy }
    let prompt = try String(contentsOf: store.folder(source).appendingPathComponent("direct-prompt"), encoding: .utf8)
    #expect(prompt.contains("専門的な回答-52"))
  }

  @Test func removingProjectStopsActiveSpecialistEvenBeforeAWorkerStarts() async throws {
    defer { cleanup() }
    let (store, bot, _) = try makeStore(cli: fixture())
    let folder = root.appendingPathComponent("project")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let project = Project(folder: folder)
    var design = bot
    design.projectIDs = [project.id]
    #expect(store.saveBot(design, adding: [project]))
    #expect(store.requestDelegation(to: [design], task: "担当の確認"))
    let wait = FlowTests().wait
    try await wait { !store.pending.isEmpty || store.turns.isEmpty }
    let approval = try #require(store.pending.first)
    #expect(store.removeProject(project))
    #expect(store.pending.isEmpty)
    #expect(store.turns.values.allSatisfy { $0.cancelled })
    store.answer(approval, 0)
    try await wait { store.turns.isEmpty }
    #expect(store.workItems.first?.status == "中断")
  }

  @Test func followUpBeforeOtherBotFinishesReopensItsBranch() async throws {
    defer { cleanup() }
    let (store, design, support) = try makeStore(cli: fixture())
    let origin = try propose(store, [
      #"{"delegate":"\#(design.id)","task":"調査を分担"}"#,
      #"{"delegate":"\#(support.id)","task":"案内を作成"}"#
    ])
    let key = WorkItem.key(store.mainBotID, origin)
    let wait = FlowTests().wait
    store.answer(try #require(store.pending.first), 0)
    try await wait { store.turns.isEmpty }
    store.answer(try #require(store.pending.first { $0.proposal != nil }), 0)
    try await wait { store.pending.count == 2 || store.turns.isEmpty }
    store.answer(try #require(store.pending.first { $0.jobID != nil }), 0)
    try await wait { store.turns.isEmpty }
    let group = try #require(store.workItem(key))
    #expect(group.delegations.first?.outcome == .completed)
    let done = try #require(group.assigned(to: design.id))
    #expect(done.id == key && done.status == "完了" && !done.active)
    #expect(done.jobs.count == 1 && done.delegations.count == 1)
    let waiting = try #require(group.assigned(to: support.id))
    #expect(waiting.id == key && waiting.active && waiting.status == "承認待ち")
    #expect(waiting.jobs.isEmpty && waiting.approvals.count == 1)
    store.navigate(.conversation, botID: design.id)
    let job = try #require(store.jobs.first)
    store.followUp(job.id, "変更を確認")
    #expect(store.workItem(key)?.delegations.first?.outcome == nil)
    try await wait { store.pending.count == 2 || store.turns.isEmpty }
    store.stopJob(job.id)
    try await wait { store.turns.isEmpty }
    store.answer(try #require(store.pending.first), 1)
    #expect(store.workItem(key)?.delegations.first?.outcome == .interrupted)
    #expect(store.workItem(key)?.status == "中断")
  }

  @Test func stalePermissionsCannotApproveANewTurnUsingTheSameKey() throws {
    defer { cleanup() }
    let (store, bot, _) = try makeStore()
    let old = Turn(botID: bot.id, jobID: nil, scheduled: nil, choice: bot.main)
    store.turns[bot.id] = old
    var replies = [Int?]()
    store.receive(.approval("操作", ["許可", "拒否"], { replies.append($0) }), key: bot.id, nonce: old.nonce)
    let approval = try #require(store.pending.first)
    let current = Turn(botID: bot.id, jobID: nil, scheduled: nil, choice: bot.main)
    store.turns[bot.id] = current
    store.answer(approval, 0)
    #expect(replies == [nil])
    #expect(store.pending.isEmpty)
    #expect(store.turns[bot.id]?.cancelled == false)
    store.receive(.approval("新しい操作", ["許可", "拒否"], { replies.append($0) }), key: bot.id, nonce: current.nonce)
    let live = try #require(store.pending.first)
    store.answer(live, -1)
    #expect(replies == [nil] && store.pending.count == 1)
    store.answer(live, 0)
    #expect(replies == [nil, 0] && store.pending.isEmpty)
  }

  @Test func twoProfilesRunTheSameBotAndAccountConcurrentlyWithoutCrossingApprovalsOrResults() async throws {
    defer { cleanup() }
    let cli = try fixture()
    let app = ProfileController(root: root, executable: { _ in cli })
    let first = try #require(app.active)
    let specialist = Bot(id: "design", name: "設計", allowed: [work.id], main: work.chatDefault)
    func start(_ store: Store, marker: String) throws {
      store.addAccount(work)
      store.library.bots.append(specialist)
      #expect(store.setChatChoice(work.chatDefault))
      try store.saveSharedNote(marker, note: .memory, expecting: "")
      #expect(store.requestDelegation(to: [specialist], task: "調査を分担 / " + marker))
    }
    try start(first, marker: "personal-514")
    try app.create(name: "仕事", symbol: "briefcase")
    let second = try #require(app.active)
    try start(second, marker: "work-276")
    let wait = FlowTests().wait
    try await wait { first.turns.isEmpty && second.turns.isEmpty }
    for store in [first, second] {
      let approval = try #require(store.pending.first)
      #expect(approval.proposal?.project == .taskFolder)
      store.answer(approval, 0)
    }
    try await wait { !first.pending.isEmpty && !second.pending.isEmpty }
    let firstPermission = try #require(first.pending.first)
    let secondPermission = try #require(second.pending.first)
    second.answer(firstPermission, 0)
    first.answer(secondPermission, 0)
    #expect(first.pending.count == 1 && second.pending.count == 1)
    try app.select(try #require(first.profileID))
    second.answer(secondPermission, 0)
    try await wait { second.turns.isEmpty }
    #expect(first.workItems.first?.status == "承認待ち")
    #expect(second.workItems.first?.status == "完了")
    first.stopJob(try #require(firstPermission.jobID))
    try await wait { first.turns.isEmpty }
    #expect(first.workItems.first?.status == "中断")
    for (store, own, other) in [(first, "personal-514", "work-276"), (second, "work-276", "personal-514")] {
      let directory = try #require(store.library.jobs.first?.path)
      #expect(directory.hasPrefix(store.home.path + "/tasks/"))
      let worker = try String(contentsOfFile: directory + "/worker-prompt", encoding: .utf8)
      let prompt = try String(contentsOf: store.folder(specialist.id).appendingPathComponent("specialist-prompt"),
                              encoding: .utf8)
      #expect(prompt.contains(store.home.path + "/accounts/" + work.id))
      #expect(worker.contains(own) && !worker.contains(other))
      #expect(prompt.contains(own) && !prompt.contains(other))
      #expect(try store.history(store.mainBotID).search(other).isEmpty)
      #expect(try store.history(specialist.id).search(other).isEmpty)
    }
    let restored = ProfileController(root: root, executable: { _ in nil })
    #expect(restored.active?.workItems.first?.status == "中断")
    try restored.select(try #require(second.profileID))
    #expect(restored.active?.workItems.first?.status == "完了")
    #expect(restored.active?.messages.last?.text.contains("検証結果-43") == true)
  }
}
