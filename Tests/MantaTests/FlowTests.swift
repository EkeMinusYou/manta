import Foundation
import Testing

@testable import Manta

@MainActor
struct FlowTests {
  @Test func historySearchDistinguishesUnreadableHistoryFromNoMatches() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root)
    store.addBot("ソラ")
    #expect(try store.search("週次報告").isEmpty)
    let unavailable = Bot(id: "unavailable", name: "ミナ")
    store.library.bots.append(unavailable)
    let database = store.folder(unavailable.id).appendingPathComponent("manta-history.sqlite3")
    try FileManager.default.createDirectory(at: database, withIntermediateDirectories: true)
    store.selected = unavailable.id
    #expect(throws: HistoryError.self) { try store.search("週次報告") }
    try FileManager.default.removeItem(at: database)
    #expect(try store.search("週次報告").isEmpty)
  }

  func wait(_ condition: () -> Bool) async throws {
    for _ in 0..<250 {
      if condition() { return }
      try await Task.sleep(for: .milliseconds(20))
    }
    throw MantaError("テストの応答待ちがタイムアウトしました。")
  }

  @Test func conversationAndIndependentJobs() async throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try fm.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: root) }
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
    case "$PWD" in
      */one|*/two)
        echo '{"method":"item/commandExecution/requestApproval","id":8,"params":{"threadId":"test","command":"test","availableDecisions":["accept","decline"]}}'
        read -r decision
        echo '{"method":"item/agentMessage/delta","params":{"threadId":"test","itemId":"a","delta":"worker ok"}}'
        ;;
      *)
        prefix=$(printf '%s' "$prompt" | grep -o 'MANTA\[[A-Z0-9-]*\]' | head -1)
        printf '{"method":"item/agentMessage/delta","params":{"threadId":"test","itemId":"a","delta":"了解。\\n%s{\\"remember\\":\\"報告は金曜\\"}"}}\n' "$prefix"
        ;;
    esac
    echo '{"method":"turn/completed","params":{"threadId":"test","turn":{"status":"completed"}}}'
    """#.write(to: cli, atomically: true, encoding: .utf8)
    try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: cli.path)
    let store = Store(home: root, executable: { _ in cli })
    let acct = Account(provider: .codex, name: "work")
    store.addAccount(acct)
    store.addBot("ミナ")
    var bot = try #require(store.bot)
    bot.allowed = [acct.id]
    bot.main = Choice(accountID: acct.id)
    store.saveBot(bot)
    store.draft = "報告は金曜に"
    store.send()
    try await wait { !store.busy }
    #expect(store.messages.last?.text == "了解。")
    #expect(store.memory.contains("報告は金曜"))
    let restored = Store(home: root, executable: { _ in cli })
    #expect(restored.selected == restored.mainBotID)
    #expect(restored.selected != bot.id)
    #expect(try restored.search("金曜").isEmpty)
    #expect(restored.memory.isEmpty)
    restored.navigate(.conversation, botID: bot.id)
    #expect(try restored.search("金曜").first?.role == "user")
    #expect(restored.memory.contains("金曜"))
    #expect(restored.memorySections.first?.source?.id == restored.messages.first?.id)
    #expect(restored.library.sessions[bot.id] == "test")
    let original = try #require(restored.messages.last)
    restored.replyTo(original, selection: "了解")
    restored.draft = "確認できました"
    restored.send()
    #expect(restored.draft.isEmpty && restored.reply == nil)
    try await wait { !restored.busy }
    let response = try #require(try restored.search("確認できました").first)
    #expect(response.sourceID == original.id)
    #expect(response.quote == "了解")
    #expect(restored.messages.last?.requestID == response.id)
    for name in ["one", "two"] {
      let dir = root.appendingPathComponent(name)
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
      restored.addProject(dir)
    }
    bot.projectIDs = restored.projects.map(\.id)
    #expect(restored.saveBot(bot))
    let current = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    restored.turns[bot.id] = current
    restored.draft = "続いて相談する内容"
    restored.replyTo(original, selection: "了解")
    #expect(restored.requestWork("テスト", projectIDs: Set(bot.projectIDs)))
    #expect(restored.draft == "続いて相談する内容")
    try await wait { restored.approvals.count == 2 }
    #expect(restored.reply?.id == original.id)
    #expect(restored.busy)
    #expect(restored.turns[bot.id]?.nonce == current.nonce)
    restored.turns[bot.id] = nil
    let request = try #require(restored.messages.first { $0.role == "user" && $0.text == "テスト" })
    #expect(restored.jobs.allSatisfy { $0.originMessageID == request.id })
    let one = restored.jobs[0].id
    let two = restored.jobs[1].id
    restored.followUp(two, "再確認")
    restored.stopJob(one)
    let approval = try #require(restored.approvals.first(where: { $0.jobID == two }))
    restored.answer(approval, 0)
    try await wait {
      restored.approvals.contains(where: { $0.id != approval.id && $0.jobID == two })
    }
    restored.answer(try #require(restored.approvals.first(where: { $0.jobID == two })), 0)
    try await wait { restored.turns.isEmpty }
    #expect(restored.messages.filter { $0.requestID == request.id && $0.role == "system" }.count == 1)
    #expect(restored.jobs.first { $0.id == one }?.status == "中断")
    #expect(restored.jobs.first { $0.id == two }?.status == "完了")
    #expect(restored.jobs.first { $0.id == two }?.originMessageID == request.id)
    let reopened = Store(home: root, executable: { _ in nil })
    #expect(reopened.jobs.isEmpty)
    reopened.navigate(.conversation, botID: bot.id)
    #expect(reopened.jobs.compactMap(\.originMessageID) == [request.id, request.id])
    var scheduled = Automation(botID: bot.id, name: "一回", prompt: "予約した作業")
    scheduled.project = restored.projects.first
    scheduled.startsAt = Date().addingTimeInterval(-100)
    #expect(restored.scheduler.save(scheduled))
    restored.tick()
    try await wait { restored.approvals.count == 1 }
    let trigger = try #require(restored.messages.first {
      $0.role == "system" && $0.text.hasPrefix("予約実行") && $0.text.contains(scheduled.prompt)
    })
    let scheduledJob = try #require(restored.jobs.first { $0.prompt == scheduled.prompt })
    #expect(scheduledJob.originMessageID == trigger.id)
    #expect(scheduledJob.originMessageID != request.id)
    #expect(restored.scheduler.runs.first?.finishedAt == nil)
    restored.answer(try #require(restored.approvals.first), 0)
    try await wait { restored.scheduler.runs.first?.finishedAt != nil }
    restored.tick()
    #expect(restored.scheduler.runs.count == 1)
    #expect(restored.scheduler.runs.first?.result?.contains("worker ok") == true)
    bot.allowed = []
    bot.main = Choice()
    restored.saveBot(bot)
    restored.followUp(two, "再開")
    #expect(restored.turns.isEmpty)
    #expect(restored.error != nil)
  }
}

extension FlowTests {
  @Test func simultaneousAccountsRemainSeparatedOnAuthenticationFailure() async throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try fm.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? fm.removeItem(at: root) }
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
    printf '%s\n' "$CODEX_HOME" >> "$PWD/observed"
    case "$CODEX_HOME" in
      */personal)
        echo '{"method":"turn/completed","params":{"threadId":"test","turn":{"status":"failed","error":{"message":"authentication failed"}}}}'
        ;;
      */work)
        echo '{"method":"item/agentMessage/delta","params":{"threadId":"test","itemId":"a","delta":"work result"}}'
        echo '{"method":"turn/completed","params":{"threadId":"test","turn":{"status":"completed"}}}'
        ;;
      *) exit 2 ;;
    esac
    """#.write(to: cli, atomically: true, encoding: .utf8)
    try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: cli.path)
    let store = Store(home: root, executable: { _ in cli })
    let personal = Account(provider: .codex, name: "personal")
    let work = Account(provider: .codex, name: "work")
    store.addAccount(personal)
    store.addAccount(work)
    store.addBot("ミナ", accountID: personal.id)
    var bot = try #require(store.bot)
    bot.allowed.append(work.id)
    bot.worker = Choice(accountID: work.id)
    let project = root.appendingPathComponent("project")
    try fm.createDirectory(at: project, withIntermediateDirectories: false)
    let assigned = Project(folder: project)
    bot.projectIDs = [assigned.id]
    #expect(store.saveBot(bot, adding: [assigned]))
    store.draft = "個人用"
    store.send()
    #expect(store.jobs.isEmpty)
    #expect(store.requestWork("業務用", projectIDs: [assigned.id]))
    try await wait { store.turns.isEmpty }
    let botLog = store.folder(bot.id).appendingPathComponent("observed")
    let jobLog = project.appendingPathComponent("observed")
    #expect(try String(contentsOf: botLog, encoding: .utf8) == AgentRun.accountDirectory(personal, home: root).path + "\n")
    #expect(try String(contentsOf: jobLog, encoding: .utf8) == AgentRun.accountDirectory(work, home: root).path + "\n")
    #expect(store.library.sessions[bot.id] == nil)
    #expect(store.jobs.first?.status == "完了")
    #expect(try store.search("authentication failed").count == 1)
    #expect(try store.search("work result").count == 1)
  }
}
