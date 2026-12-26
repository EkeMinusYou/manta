import Foundation
import Testing
@testable import Manta

struct SubagentTests {
  @Test func codexApprovalsAreScopedAndChildOutputStaysSeparate() throws {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/sh")
    process.arguments = ["-eu", "-c", #"""
      read -r init
      echo '{"id":1,"result":{}}'
      read -r initialized
      read -r start
      echo '{"id":2,"result":{"thread":{"id":"root"}}}'
      read -r turn
      echo '{"id":3,"result":{"turn":{"id":"parent"}}}'
      echo '{"method":"thread/started","params":{"thread":{"id":"other","parentThreadId":"foreign"}}}'
      echo '{"method":"item/commandExecution/requestApproval","id":5,"params":{"threadId":"other"}}'
      read -r rejected
      case "$rejected" in *'"error"'*) ;; *) exit 2 ;; esac
      echo '{"method":"item/completed","params":{"threadId":"root","item":{"type":"collabAgentToolCall","tool":"spawnAgent","senderThreadId":"root","receiverThreadIds":["child"],"status":"completed"}}}'
      echo '{"method":"thread/started","params":{"thread":{"id":"child","parentThreadId":"root","agentNickname":"Scout"}}}'
      echo '{"method":"item/commandExecution/requestApproval","id":6,"params":{"threadId":"child","availableDecisions":["accept","decline"]}}'
      read -r answer
      case "$answer" in *'"decision":"decline"'*) ;; *) exit 3 ;; esac
      echo '{"method":"item/agentMessage/delta","params":{"threadId":"child","delta":"private"}}'
      echo '{"method":"thread/tokenUsage/updated","params":{"threadId":"child","tokenUsage":{"total":{"totalTokens":42}}}}'
      echo '{"method":"thread/tokenUsage/updated","params":{"threadId":"child","tokenUsage":{"total":{"totalTokens":42}}}}'
      echo '{"method":"turn/completed","params":{"threadId":"child","turn":{"status":"completed"}}}'
      echo '{"method":"item/commandExecution/requestApproval","id":7,"params":{"threadId":"child"}}'
      read -r stale
      case "$stale" in *'"error"'*) ;; *) exit 4 ;; esac
      echo '{"method":"item/agentMessage/delta","params":{"threadId":"root","delta":"parent"}}'
      echo '{"method":"turn/completed","params":{"threadId":"root","turn":{"status":"completed"}}}'
      """#]
    let wire = AgentWire(process: process)
    try process.run()
    defer { wire.close(); if process.isRunning { process.terminate() }; process.waitUntilExit() }
    var approvals = [String]()
    var child: NativeChild?
    var response = ""
    try CodexTurn(wire: wire) { event in
      switch event {
      case .approval(let detail, _, let answer): approvals.append(detail); answer(1)
      case .child(let value): child = value
      case .text(let chunk): response += chunk
      case .usage: Issue.record("Child charged to parent")
      default: break
      }
    }.run(cwd: FileManager.default.temporaryDirectory, choice: Choice(), session: nil, prompt: "Check")
    #expect(approvals.count == 1 && approvals[0].contains("Scout"))
    #expect(response == "parent")
    #expect(child?.state == .completed && child?.tokens == 42)
  }

  @Test func claudeCorrelatesTaskAndToolAndIgnoresChildDeltas() {
    var rows = [String: NativeChild]()
    let registry = ChildRegistry { if case .child(let row) = $0 { rows[row.id] = row } }
    _ = registry.claude(["type":"assistant", "message":["content":[["type":"tool_use","id":"agent","name":"Agent","input":["description":"Check"]]]]])
    _ = registry.claude(["type":"system","subtype":"task_started","tool_use_id":"agent","task_id":"t"])
    #expect(registry.claude(["type":"stream_event","parent_tool_use_id":"agent"]))
    _ = registry.claude(["type":"system","subtype":"task_progress","task_id":"t","usage":["total_tokens":70]])
    _ = registry.claude(["type":"system","subtype":"task_notification","task_id":"t","status":"completed","usage":["total_tokens":90]])
    #expect(rows.count == 1 && rows["agent"]?.state == .completed)
    #expect(NativeChild.subtotal(Array(rows.values)) == 90)
  }

  @Test func acpOnlyAcceptsCurrentTreeAndPersistsReport() throws {
    var turn = Turn(botID: "test", jobID: nil, scheduled: nil)
    let registry = ChildRegistry { if case .child(let child) = $0 { turn.children.append(child) } }
    let frame: WireObject = ["rootSessionId":"r","childSessionId":"a","state":"completed","tokens":51]
    _ = registry.acp("antigravity/session/child_update", frame, root: "foreign", provider: .agy)
    #expect(turn.children.isEmpty)
    _ = registry.acp("antigravity/session/child_update", frame, root: "r", provider: .agy)
    _ = registry.acp("opencode/session/child_update", ["rootSessionId":"r","childSessionId":"b","parentSessionId":"r","status":"running"], root:"r", provider:.go)
    #expect(turn.children.count == 2)
    #expect(turn.childReport?.last?.state == .unknown)
    #expect(NativeChild.subtotal(turn.children) == 51)
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    let answer = Message(role:"assistant", text:"Done", children:turn.childReport)
    try History(folder:folder).append(answer)
    #expect(try History(folder:folder).message(answer.id)?.children == turn.childReport)
  }
}

extension SubagentTests {
  @Test func nestedAcpRequiresKnownParentAndSuppliesApprovalLabel() {
    var last: NativeChild?
    let registry = ChildRegistry { if case .child(let row) = $0 { last = row } }
    func report(_ parent: String, _ id: String) {
      let frame: WireObject = ["sessionId": parent, "update": [
        "sessionUpdate": "subagent_update", "sessionId": id, "title": "Tests", "state": ["state": "running"]
      ] as WireObject]
      _ = registry.acp("session/update", frame, root: "main", provider: .go)
    }
    report("unknown", "other")
    #expect(last == nil)
    report("main", "child")
    report("child", "grandchild")
    #expect(last?.depth == 2)
    let detail = registry.label("grandchild") + #"{"command":"swift test","reason":"Verify"}"#
    let approval = Approval(botID: "a", detail: detail, options: ["Allow"],
                            action: .permission(key: "a", nonce: "n", reply: { _ in }))
    #expect(approval.commandText == "サブエージェント · Tests\nswift test\nVerify")
  }
}
