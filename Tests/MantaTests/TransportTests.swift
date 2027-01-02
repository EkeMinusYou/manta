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
        case "$turn" in *'"effort":"xhigh"'*) ;; *) exit 8 ;; esac
        printf '%s\n' '{"id":3,"result":{"turn":{"id":"turn"}}}'
        printf '%s\n' '{"method":"item/commandExecution/requestApproval","id":7,"params":{"threadId":"saved","availableDecisions":"decline"}}'
        IFS= read -r unsupported
        case "$unsupported" in *'"error"'*'"id":7'*) ;; *) exit 4 ;; esac
        printf '%s\n' '{"method":"item/commandExecution/requestApproval","id":9,"params":{"threadId":"saved","command":"printf OK","availableDecisions":["accept",{"acceptWithExecpolicyAmendment":{"execpolicyAmendment":["printf"]}},"decline"]}}'
        IFS= read -r answer
        case "$answer" in *'"decision":"accept"'*) ;; *) exit 3 ;; esac
        printf '%s\n' '{"method":"item/agentMessage/delta","params":{"threadId":"saved","itemId":"text","delta":"金曜日"}}'
        printf '%s\n' '{"method":"item/completed","params":{"threadId":"saved","item":{"id":"text","type":"agentMessage","text":"金曜日"}}}'
        printf '%s\n' '{"method":"account/rateLimits/updated","params":{"rateLimits":{"limitId":"codex","primary":{"usedPercent":22,"windowDurationMins":300}}}}'
        printf '%s\n' '{"method":"thread/tokenUsage/updated","params":{"threadId":"saved","turnId":"previous","tokenUsage":{"last":{"inputTokens":900},"modelContextWindow":2000}}}'
        printf '%s\n' '{"method":"thread/tokenUsage/updated","params":{"threadId":"other","turnId":"turn","tokenUsage":{"last":{"inputTokens":776},"modelContextWindow":2000}}}'
        printf '%s\n' '{"method":"thread/tokenUsage/updated","params":{"threadId":"saved","turnId":"turn","tokenUsage":{"total":{"inputTokens":1990},"last":{"inputTokens":68,"outputTokens":11,"cachedInputTokens":42,"cacheWriteInputTokens":6,"totalTokens":79},"modelContextWindow":2000}}}'
        printf '%s\n' '{"method":"turn/completed","params":{"threadId":"saved","turn":{"status":"completed"}}}'
        """#]
        let wire = AgentWire(process: process)
        try process.run()
        defer { wire.close(); if process.isRunning { process.terminate() }; process.waitUntilExit() }
        var result = ""
        var readings = [UsageReading]()
        var permissionCount = 0
        try CodexTurn(wire: wire) { event in
            switch event {
            case .text(let chunk): result += chunk
            case .session(let id): XCTAssertEqual(id, "saved")
            case .usage(let usage): readings.append(usage)
            case .approval(_, let options, let answer):
                permissionCount += 1
                XCTAssertEqual(options, ["今回のみ許可", "拒否"])
                answer(0)
                answer(1)
            default: break
            }
        }.run(cwd: URL(fileURLWithPath: "/tmp"), choice: Choice(effort: "xhigh"), session: "saved", prompt: "Report day?")
        XCTAssertEqual(permissionCount, 1)
        XCTAssertEqual(result, "金曜日")
        XCTAssertEqual(readings.count, 2)
        XCTAssertEqual(readings.first?.windows, [
            UsageWindow(id: "codex/primary", label: "5時間", usedPercent: 22)
        ])
        XCTAssertEqual(readings.last?.tokens, UsageTokens(
            input: 68, output: 11, cacheRead: 42, cacheWrite: 6, contextUsed: 79, contextLimit: 2000
        ))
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
        printf '%s\n' '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","rateLimitType":"five_hour","unifiedWindows":{"five_hour":{"utilization":0,"resetsAt":1900000001},"seven_day":{"utilization":0.25,"resetsAt":1900000002},"seven_day_opus":{"utilization":false}}}}'
        printf '%s\n' '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","rateLimitType":"seven_day_sonnet","resetsAt":1900000003}}'
        printf '%s\n' '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed_warning","rateLimitType":"seven_day_opus","utilization":0.75}}'
        printf '%s\n' '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}'
        printf '%s\n' '{"type":"result","subtype":"success","session_id":"uuid","usage":{"input_tokens":31,"output_tokens":18,"cache_read_input_tokens":90,"cache_creation_input_tokens":null}}'
        """#]
        let wire = AgentWire(process: process)
        try process.run()
        defer { wire.close(); if process.isRunning { process.terminate() }; process.waitUntilExit() }
        var result = ""
        var readings = [UsageReading]()
        try ClaudeTurn(wire: wire) { event in
            switch event {
            case .text(let chunk): result += chunk
            case .approval(let prompt, _, let answer):
                XCTAssertTrue(prompt.contains("printf OK"))
                answer(1)
            case .session(let id): XCTAssertEqual(id, "uuid")
            case .usage(let usage): readings.append(usage)
            default: break
            }
        }.run(prompt: "Describe the command.")
        XCTAssertEqual(result, "Done")
        XCTAssertEqual(readings.count, 4)
        XCTAssertEqual(readings.first?.windows, [
            UsageWindow(id: "claude/five_hour", label: "5時間", usedPercent: 0,
                        resetsAt: Date(timeIntervalSince1970: 1_900_000_001)),
            UsageWindow(id: "claude/seven_day", label: "週間", usedPercent: 25,
                        resetsAt: Date(timeIntervalSince1970: 1_900_000_002)),
        ])
        let exhausted = try XCTUnwrap(readings.first(where: { $0.windows.first?.group == "Sonnet" })?.windows.first)
        XCTAssertNil(exhausted.usedPercent)
        XCTAssertTrue(exhausted.limited)
        XCTAssertEqual(exhausted.resetsAt, Date(timeIntervalSince1970: 1_900_000_003))
        XCTAssertEqual(readings.first(where: { $0.windows.first?.group == "Opus" })?.windows.first?.usedPercent, 75)
        XCTAssertEqual(readings.last?.tokens, UsageTokens(input: 31, output: 18, cacheRead: 90))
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
        case "$model" in *'"model"'*'"value":"opencode-go/kimi-k3/max"'*) ;; *) exit 3 ;; esac
        printf '%s\n' '{"id":3,"result":{"configOptions":[{"id":"model","currentValue":"opencode-go/kimi-k3"},{"id":"effort","category":"thought_level","currentValue":"max"}]}}'
        IFS= read -r prompt
        printf '%s\n' '{"id":"ask","method":"session/request_permission","params":{"sessionId":"saved","toolCall":{"title":"Read test file"},"options":[{"name":"Allow once","optionId":"once"},{"name":"Reject","optionId":"deny"}]}}'
        IFS= read -r answer
        case "$answer" in *'"optionId":"deny"'*) ;; *) exit 4 ;; esac
        printf '%s\n' '{"method":"session/update","params":{"sessionId":"saved","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Rejected"}}}}'
        printf '%s\n' '{"method":"session/update","params":{"sessionId":"other","update":{"sessionUpdate":"usage_update","used":99,"size":100}}}'
        printf '%s\n' '{"method":"session/update","params":{"sessionId":"saved","update":{"sessionUpdate":"usage_update","used":45,"size":100,"_meta":{"opencode/child-session":{"id":"child"}}}}}'
        printf '%s\n' '{"method":"session/update","params":{"sessionId":"saved","update":{"sessionUpdate":"usage_update","used":false,"size":100}}}'
        printf '%s\n' '{"method":"session/update","params":{"sessionId":"saved","update":{"sessionUpdate":"usage_update","used":73,"size":200}}}'
        printf '%s\n' '{"id":4,"result":{"stopReason":"end_turn","usage":{"inputTokens":70,"outputTokens":3,"totalTokens":73}}}'
        """#]
        let wire = AgentWire(process: process)
        try process.run()
        defer { wire.close(); if process.isRunning { process.terminate() }; process.waitUntilExit() }
        var result = ""
        var readings = [UsageReading]()
        try ACPTurn(wire: wire, emit: { event in
            switch event {
            case .text(let chunk): result += chunk
            case .approval(_, let options, let answer):
                XCTAssertEqual(options, ["Allow once", "Reject"])
                answer(1)
            case .usage(let usage): readings.append(usage)
            default: break
            }
        }, provider: .go).run(cwd: URL(fileURLWithPath: "/tmp"), choice: Choice(effort: "max"), session: "saved", prompt: "Read test file.")
        XCTAssertEqual(result, "Rejected")
        XCTAssertEqual(readings, [
            UsageReading(tokens: UsageTokens(contextUsed: 73, contextLimit: 200)),
            UsageReading(tokens: UsageTokens(input: 70, output: 3, contextUsed: 73, contextLimit: 200),
                         samples: [try XCTUnwrap(UsageSample(model: "opencode-go/kimi-k3", tokens: UsageTokens(input: 70, output: 3)))]),
        ])
    }
}
