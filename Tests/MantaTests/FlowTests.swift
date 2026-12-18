import Foundation
import Testing

@testable import Manta

@MainActor
struct FlowTests {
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
    #expect(restored.search("金曜").first?.role == "user")
    #expect(restored.memory.contains("金曜"))
    #expect(restored.memorySections.first?.source?.id == restored.messages.first?.id)
    #expect(restored.library.sessions[bot.id] == "test")
    for name in ["one", "two"] {
      let dir = root.appendingPathComponent(name)
      try fm.createDirectory(at: dir, withIntermediateDirectories: true)
      restored.addProject(dir)
    }
    restored.selectedProjects = Set(restored.projects.map(\.path))
    restored.draft = "テスト"
    restored.send()
    try await wait { restored.approvals.count == 2 }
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
    #expect(restored.jobs.first { $0.id == one }?.status == "中断")
    #expect(restored.jobs.first { $0.id == two }?.status == "完了")
    var scheduled = Automation(botID: bot.id, name: "一回", prompt: "予約した作業")
    scheduled.project = restored.projects.first
    scheduled.startsAt = Date().addingTimeInterval(-100)
    #expect(restored.scheduler.save(scheduled))
    restored.tick()
    try await wait { restored.approvals.count == 1 }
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
