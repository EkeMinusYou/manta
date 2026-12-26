import Foundation
import Testing
@testable import Manta

@MainActor
struct ChatControlTests {
  private func fixture(_ root: URL, _ reply: String) throws -> Store {
    let cli = root.appendingPathComponent("fixture")
    let store = Store(home: root, executable: { _ in cli })
    let account = Account(provider: .codex, name: "sample")
    store.addAccount(account)
    _ = try #require(store.addBot("開発", accountID: account.id))
    let script = #"""
    #!/bin/sh
    set -eu
    read -r init
    echo '{"id":1,"result":{}}'
    read -r ready
    read -r session
    echo '{"id":2,"result":{"thread":{"id":"example"}}}'
    read -r prompt
    echo '{"id":3,"result":{"turn":{"id":"turn"}}}'
    \#(reply)
    echo '{"method":"turn/completed","params":{"threadId":"example","turn":{"status":"completed"}}}'
    """#
    try script.write(to: cli, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: cli.path)
    return store
  }

  @Test func liveSteeringWaitsForAcknowledgementAndQueueNeverInterrupts() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try fixture(root, #"""
    read -r steer
    echo "$steer" | grep -q 'expectedTurnId'
    echo "$steer" | grep -q '追加指示'
    ticket=$(echo "$steer" | grep -Eo 'steer/[A-Za-z0-9-]+' | head -1)
    echo '{"id":"'"$ticket"'","result":{"turnId":"turn"}}'
    echo '{"method":"item/agentMessage/delta","params":{"itemId":"x","delta":"完了"}}'
    """#)
    let id = store.selected
    store.draft = "開始"
    store.send()
    defer { store.stop() }
    try await FlowTests().wait { store.turns[id]?.steer != nil }
    store.draft = "後で"
    store.send(queue: true)
    #expect(store.outbox[id]?.first?.text == "後で")
    #expect(store.turns[id]?.cancelled == false)
    store.outbox[id] = nil
    store.draft = "追加指示"
    store.send()
    #expect(!store.messages.contains { $0.text == "追加指示" })
    try await FlowTests().wait { !store.busy }
    #expect(store.messages.map(\.text) == ["開始", "追加指示", "完了"])
  }

  @Test func restoredGoalContinuesAndCollectsResults() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try fixture(root, #"""
    prefix=$(printf '%s\n' "$prompt" | grep -Eo 'MANTA\[[A-Za-z0-9-]+\]' | head -1)
    state=continue
    if echo "$session" | grep -q resume; then state=complete; fi
    printf '%s\n' '{"method":"item/agentMessage/delta","params":{"itemId":"x","delta":"verified\n'"$prefix"'{\"goal\":\"'"$state"'\"}"}}'
    """#)
    let id = store.selected
    let choice = try #require(store.bot?.main)
    store.library.goals = [id: try BotGoal("--minutes=5 動作を確認", choice: choice)]
    store.save()
    let restored = Store(home: root, executable: store.executable)
    restored.advanceGoals()
    try await FlowTests().wait { restored.turns.isEmpty }
    let goal = try #require(restored.library.goals?[id])
    #expect(goal.state == .done, "\(goal.progress)")
    #expect(goal.rounds == 2)
    #expect(goal.results.count == 2)
    #expect(goal.task == "動作を確認")
  }

  @Test func planNeedsApprovalAndCompactOnlyRotatesSuccessfulSession() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try fixture(root, #"""
    echo '{"method":"item/agentMessage/delta","params":{"itemId":"x","delta":"確認項目"}}'
    """#)
    let id = store.selected
    store.library.sessions[id] = "old"
    store.draft = "/plan テスト"
    store.send()
    try await FlowTests().wait { !store.busy }
    #expect(store.library.sessions[id] == "old")
    #expect(store.library.plans?[id]?.text == "確認項目")
    store.draft = "/plan approve"
    store.send()
    #expect(store.busy)
    try await FlowTests().wait { !store.busy }
    #expect(store.library.plans?[id] == nil)
    #expect(store.library.sessions[id] == "example")
    store.draft = "/compact"
    store.send()
    try await FlowTests().wait { !store.busy }
    #expect(store.library.sessions[id] == nil)
    #expect(store.library.summaries?[id]?.text == "確認項目")
    #expect(store.messages.first?.text == "/plan テスト")
    store.draft = "/context"
    store.send()
    #expect(store.commandInfo[id]?.contains("要約あり") == true)
    #expect(!store.busy)
  }

  @Test func rejectedSteerQueuesAndStaleAcknowledgementIsIgnored() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try fixture(root, "exit 1")
    let bot = try #require(store.bot)
    var turn = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    turn.choice = bot.main
    turn.steer = { _, _ in }
    store.turns[bot.id] = turn
    store.draft = "保留"
    store.send()
    let ticket = try #require(store.turns[bot.id]?.steering?.0)
    store.receive(.steerResponse(ticket, true), key: bot.id, nonce: "expired")
    #expect(store.messages.isEmpty)
    store.receive(.steerResponse(ticket, false), key: bot.id, nonce: turn.nonce)
    #expect(store.outbox[bot.id]?.first?.text == "保留")
    #expect(store.turns[bot.id]?.steering == nil)
    #expect(store.messages.isEmpty)
  }

  @Test func failedSummaryAndBlockedGoalPreserveState() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try fixture(root, "exit 1")
    let id = store.selected
    _ = try store.record(id, "user", "変更前")
    store.library.sessions[id] = "saved"
    store.draft = "/compact"
    store.send()
    try await FlowTests().wait { !store.busy }
    #expect(store.library.sessions[id] == "saved")
    #expect(store.library.summaries?[id] == nil)
    store.draft = "/goal 動作確認"
    store.send()
    try await FlowTests().wait { !store.busy }
    try await FlowTests().wait { store.turns.isEmpty }
    let key = try #require(store.library.goals?.keys.first)
    #expect(store.library.goals?[key]?.state == .paused)
    store.advanceGoals()
    #expect(!store.busy)
    store.draft = "/goal cancel"
    store.send()
    #expect(store.library.goals?[key]?.state == .cancelled)
  }

  @Test func concurrentTasksDoNotOccupyOrCancelChat() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try fixture(root, #"""
    if echo "$session" | grep -q resume; then exit 1; fi
    prefix=$(printf '%s\n' "$prompt" | grep -Eo 'MANTA\[[A-Za-z0-9-]+\]' | head -1)
    printf '%s\n' '{"method":"item/agentMessage/delta","params":{"itemId":"x","delta":"verified\n'"$prefix"'{\"goal\":\"complete\"}"}}'
    """#)
    let id = store.selected
    store.library.sessions[id] = "main"
    let bot = try #require(store.bot)
    try store.startGoal("first", bot: bot)
    #expect(!store.busy)
    store.draft = "/goal second"
    store.send()
    #expect(store.turns.count == 2)
    let first = try #require(store.workItems.first { $0.title == "first" })
    let second = try #require(store.workItems.first { $0.title == "second" })
    #expect(first.id != second.id)
    try store.controlTask(first.id, "cancel")
    try await FlowTests().wait { store.turns.isEmpty }
    #expect(store.library.sessions[id] == "main")
    #expect(store.workItem(first.id)?.status == "中止")
    #expect(store.workItem(second.id)?.status == "完了")
    #expect(store.visibleTasks.count == 2)
    let restored = Store(home: root, executable: { _ in nil })
    let round = try #require(restored.library.goals?[second.id]?.results.last)
    #expect(restored.workItem(round)?.id == second.id)
    #expect(restored.visibleTasks.count == 2)
  }

  @Test func interruptedExecutionRequiresReviewAndOldLinksResolve() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try fixture(root, "exit 1")
    let bot = try #require(store.bot)
    var goal = try BotGoal("task", choice: bot.main)
    for title in ["a", "b"] {
      let request = try store.record(bot.id, "user", title)
      let reply = try store.record(bot.id, "assistant", "ok", requestID: request)
      let message = try #require(try store.history(bot.id).message(reply))
      goal.results.append(try store.keepResult(message, in: bot.id))
    }
    goal.inFlight = true
    store.library.goals = [bot.id: goal]
    store.save()
    let restored = Store(home: root, executable: store.executable)
    restored.advanceGoals()
    #expect(restored.turns.isEmpty)
    #expect(restored.visibleTasks.count == 1)
    #expect(restored.workItem(goal.results[1])?.status == "一時停止")
    #expect(restored.workItem(goal.results[0])?.executions.count == 2)
  }

  @Test func budgetsAndSuggestions() throws {
    let choice = Choice()
    var goal = try BotGoal("--tokens=100 --minutes=2 task", choice: choice)
    #expect(goal.limit == nil)
    goal.tokens = 100
    #expect(goal.limit != nil)
    #expect(throws: MantaError.self) { try BotGoal("--tokens=-2 task", choice: choice) }
    #expect(ChatSuggestion.matches("/st", .codex, []).first?.command == "steer")
    #expect(ChatSuggestion.matches("/st", .agy, []).isEmpty)
    #expect(ChatSuggestion.matches("/goal ", .codex, []).isEmpty)
  }
}
