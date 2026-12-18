import Foundation
import XCTest
@testable import Manta

final class TransportTests: XCTestCase {
    func testEnvironmentUsesProviderAccountSettings() throws {
        let home = URL(fileURLWithPath: "/tmp/example-manta")
        let codex = AgentRun.environment(Account(provider: .codex, name: "work"), home: home)
        let claude = AgentRun.environment(Account(provider: .claude, name: "home"), home: home)
        let agy = AgentRun.environment(Account(provider: .agy, name: "lab"), home: home)
        let go = AgentRun.environment(Account(provider: .go, name: "go"), home: home)
        XCTAssertEqual(codex["CODEX_HOME"], "/tmp/example-manta/accounts/codex/work")
        XCTAssertEqual(claude["CLAUDE_CONFIG_DIR"], "/tmp/example-manta/accounts/claude-code/home")
        XCTAssertEqual(agy["HOME"], "/tmp/example-manta/accounts/antigravity/lab")
        XCTAssertEqual(go["XDG_DATA_HOME"], "/tmp/example-manta/accounts/opencode-go/go/data")
        XCTAssertNil(codex["CLAUDE_CONFIG_DIR"])
        XCTAssertNil(claude["CODEX_HOME"])
        XCTAssertThrowsError(try GoModel.resolve("anthropic/claude-sonnet"))
    }

    func testCodexTurnStreamsAndReturnsSelectedPermission() throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-eu", "-c", #"""
        IFS= read -r initialize
        printf '%s\n' '{"id":1,"result":{}}'
        IFS= read -r initialized
        IFS= read -r start
        case "$start" in *'"thread/resume"'*'"threadId":"saved"'*) ;; *) exit 2 ;; esac
        printf '%s\n' '{"id":2,"result":{"thread":{"id":"saved"}}}'
        IFS= read -r turn
        printf '%s\n' '{"id":3,"result":{"turn":{"id":"turn"}}}'
        printf '%s\n' '{"method":"item/commandExecution/requestApproval","id":7,"params":{"threadId":"saved","availableDecisions":"decline"}}'
        IFS= read -r unsupported
        case "$unsupported" in *'"error"'*'"id":7'*) ;; *) exit 4 ;; esac
        printf '%s\n' '{"method":"item/commandExecution/requestApproval","id":9,"params":{"threadId":"saved","command":"printf OK","availableDecisions":["accept",{"acceptWithExecpolicyAmendment":{"execpolicyAmendment":["printf"]}},"decline"]}}'
        IFS= read -r answer
        case "$answer" in *'"decision":"accept"'*) ;; *) exit 3 ;; esac
        printf '%s\n' '{"method":"item/agentMessage/delta","params":{"threadId":"saved","itemId":"text","delta":"金曜日"}}'
        printf '%s\n' '{"method":"item/completed","params":{"threadId":"saved","item":{"id":"text","type":"agentMessage","text":"金曜日"}}}'
        printf '%s\n' '{"method":"turn/completed","params":{"threadId":"saved","turn":{"status":"completed"}}}'
        """#]
        let wire = AgentWire(process: process)
        try process.run()
        defer { wire.close(); if process.isRunning { process.terminate() }; process.waitUntilExit() }
        var result = ""
        var permissionCount = 0
        try CodexTurn(wire: wire) { event in
            switch event {
            case .text(let chunk): result += chunk
            case .session(let id): XCTAssertEqual(id, "saved")
            case .approval(_, let options, let answer):
                permissionCount += 1
                XCTAssertEqual(options, ["今回のみ許可", "拒否"])
                answer(0)
                answer(1)
            default: break
            }
        }.run(cwd: URL(fileURLWithPath: "/tmp"), choice: Choice(), session: "saved", prompt: "Report day?")
        XCTAssertEqual(permissionCount, 1)
        XCTAssertEqual(result, "金曜日")
    }

    func testClaudeTurnReturnsApprovalAndDoesNotRepeatStreamedText() throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-eu", "-c", #"""
        IFS= read -r setup
        id=$(printf '%s' "$setup" | /usr/bin/sed -E 's/.*"request_id":"([^"]+)".*/\1/')
        printf '{"type":"control_response","response":{"request_id":"%s","subtype":"success"}}\n' "$id"
        IFS= read -r message
        printf '%s\n' '{"type":"control_request","request_id":"ask","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"printf OK"},"tool_use_id":"call"}}'
        IFS= read -r answer
        case "$answer" in *'"request_id":"ask"'*'"behavior":"deny"'*) ;; *) exit 2 ;; esac
        printf '%s\n' '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Done"}}}'
        printf '%s\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"Done"}]}}'
        printf '%s\n' '{"type":"result","subtype":"success","session_id":"uuid"}'
        """#]
        let wire = AgentWire(process: process)
        try process.run()
        defer { wire.close(); if process.isRunning { process.terminate() }; process.waitUntilExit() }
        var result = ""
        try ClaudeTurn(wire: wire) { event in
            switch event {
            case .text(let chunk): result += chunk
            case .approval(let prompt, _, let answer):
                XCTAssertTrue(prompt.contains("printf OK"))
                answer(1)
            case .session(let id): XCTAssertEqual(id, "uuid")
            default: break
            }
        }.run(prompt: "Describe the command.")
        XCTAssertEqual(result, "Done")
    }

    func testOpenCodeRequiresGoModelConfirmationAndReturnsACPApproval() throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-eu", "-c", #"""
        IFS= read -r initialize
        printf '%s\n' '{"id":1,"result":{"agentInfo":{"name":"OpenCode","version":"2.6.3"},"agentCapabilities":{"sessionCapabilities":{"resume":{}}}}}'
        IFS= read -r resume
        case "$resume" in *'"session/resume"'*'"sessionId":"saved"'*) ;; *) exit 2 ;; esac
        printf '%s\n' '{"id":2,"result":{}}'
        IFS= read -r model
        case "$model" in *'"model"'*'"value":"opencode-go/kimi-k3"'*) ;; *) exit 3 ;; esac
        printf '%s\n' '{"id":3,"result":{"configOptions":[{"id":"model","currentValue":"opencode-go/kimi-k3"}]}}'
        IFS= read -r prompt
        printf '%s\n' '{"id":"ask","method":"session/request_permission","params":{"sessionId":"saved","toolCall":{"title":"Read test file"},"options":[{"name":"Allow once","optionId":"once"},{"name":"Reject","optionId":"deny"}]}}'
        IFS= read -r answer
        case "$answer" in *'"optionId":"deny"'*) ;; *) exit 4 ;; esac
        printf '%s\n' '{"method":"session/update","params":{"sessionId":"saved","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Rejected"}}}}'
        printf '%s\n' '{"id":4,"result":{"stopReason":"end_turn"}}'
        """#]
        let wire = AgentWire(process: process)
        try process.run()
        defer { wire.close(); if process.isRunning { process.terminate() }; process.waitUntilExit() }
        var result = ""
        try ACPTurn(wire: wire, emit: { event in
            switch event {
            case .text(let chunk): result += chunk
            case .approval(_, let options, let answer):
                XCTAssertEqual(options, ["Allow once", "Reject"])
                answer(1)
            default: break
            }
        }, provider: .go).run(cwd: URL(fileURLWithPath: "/tmp"), choice: Choice(), session: "saved", prompt: "Read test file.")
        XCTAssertEqual(result, "Rejected")
    }
}
