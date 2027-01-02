import Foundation

enum GoModel {
    static let standard = "opencode-go/kimi-k3"

    static func configuration() -> WireObject {
        [
            "update": "disable",
            "policies": [
                ["action": "provider.use", "resource": "*", "effect": "deny"],
                ["action": "provider.use", "resource": "opencode-go", "effect": "allow"]
            ]
        ]
    }

    static func resolve(_ requested: String) throws -> String {
        let model = requested.isEmpty ? standard : requested
        guard model.range(of: #"^opencode-go/[A-Za-z0-9][A-Za-z0-9._-]*$"#, options: .regularExpression) != nil else {
            throw AgentFailure(message: "OpenCode Go では opencode-go/ のモデルを指定してください。")
        }
        return model
    }
}

final class ACPTurn {
    private let wire: AgentWire
    private let emit: (AgentEvent) -> Void
    private let provider: Provider
    private lazy var children = ChildRegistry(emit)
    private var sessionID = ""
    private var receivingTurn = false
    private var context: UsageTokens?

    init(wire: AgentWire, emit: @escaping (AgentEvent) -> Void, provider: Provider) {
        self.wire = wire
        self.emit = emit
        self.provider = provider
    }

    func run(cwd: URL, choice: Choice, session: String?, prompt: String, images: [PromptImage] = [],
             link: CLILink? = nil, servers: [MCPServer] = []) throws {
        let response = try wire.rpc("initialize", [
            "protocolVersion": 1,
            "clientCapabilities": provider == .go ? ["_meta": ["opencode/child-session-updates": true]] : [:],
            "clientInfo": ["name": "manta", "title": "Manta", "version": "0.1.0"]
        ], jsonRPC: true, receive: receive)

        let capabilities = dict(response["agentCapabilities"])
        let supportsImages = dict(capabilities["promptCapabilities"])["image"] as? Bool == true
        var blocks: [WireObject] = []
        if !prompt.isEmpty || images.isEmpty { blocks.append(["type": "text", "text": prompt]) }
        if supportsImages {
            blocks += try images.map {
                ["type": "image", "mimeType": PromptImage.mimeType, "data": try $0.base64Data()]
            }
        } else if !images.isEmpty {
            let paths = images.map { $0.url.path }.joined(separator: "\n")
            blocks.append(["type": "text", "text": "添付画像のローカルパス\n" + paths])
        }

        if provider == .go {
            let info = dict(response["agentInfo"])
            let version = str(info["version"])
            guard str(info["name"]) == "OpenCode", version.hasPrefix("2.") || version.hasPrefix("v2.") else {
                throw AgentFailure(message: "OpenCode Go には OpenCode CLI v2 が必要です。")
            }
        }
        let definitions = try servers.map { server -> WireObject in
            var entry = server.definition
            entry["name"] = server.name
            if server.url != nil {
                guard dict(capabilities["mcpCapabilities"])["http"] as? Bool == true else {
                    throw AgentFailure(message: "このエージェントは HTTP MCP に対応していません。" + server.name)
                }
                entry["headers"] = []
            } else {
                entry["env"] = []
            }
            return entry
        }
        var params: WireObject = ["cwd": cwd.path, "mcpServers": definitions]
        let opened: WireObject
        if let session {
            params["sessionId"] = session
            let sessionCapabilities = dict(capabilities["sessionCapabilities"])
            let method = sessionCapabilities["resume"] != nil ? "session/resume" : "session/load"
            opened = try wire.rpc(method, params, jsonRPC: true, receive: receive)
            sessionID = session
        } else {
            opened = try wire.rpc("session/new", params, jsonRPC: true, receive: receive)
            sessionID = str(opened["sessionId"])
        }
        guard !sessionID.isEmpty else { throw AgentFailure(message: "エージェントがセッション ID を返しませんでした。") }
        emit(.session(sessionID))

        if provider == .go {
            let model = try GoModel.resolve(choice.model)
            let value = model + (choice.effort.map { "/" + $0 } ?? "")
            let applied = try setConfig("model", to: value)
            try verifyEffort(choice, applied: applied)
            guard options(applied).contains(where: { str($0["id"]) == "model" && str($0["currentValue"]) == model }) else {
                throw AgentFailure(message: "指定した OpenCode Go モデルを確認できませんでした。")
            }
        } else {
            if !choice.model.isEmpty {
                let target = choice.model + (choice.effort.map { "-" + $0 } ?? "")
                if let option = options(opened).first(where: { str($0["category"]) == "model" || str($0["id"]) == "model" }) {
                    let applied = try setConfig(str(option["id"]), to: target)
                    try verifyEffort(choice, applied: applied)
                } else {
                    _ = try wire.rpc("session/set_model", ["sessionId": sessionID, "modelId": target], jsonRPC: true, receive: receive)
                }
            }
            if !choice.mode.isEmpty { try setAgyMode(choice.mode, opened: opened) }
        }

        try link?.verifyOpenCode()
        receivingTurn = true
        wire.cancelWith(["jsonrpc": "2.0", "method": "session/cancel", "params": ["sessionId": sessionID]])
        let result = try wire.rpc("session/prompt", [
            "sessionId": sessionID, "prompt": blocks
        ], jsonRPC: true, timeout: nil, receive: receive)
        if str(result["stopReason"]) == "cancelled" { throw CancellationError() }
        if let tokens = TurnMetrics.acpResult(dict(result["usage"]), context: context) {
            let current = options(opened).first { str($0["category"]) == "model" || str($0["id"]) == "model" }
            let fallback = current?["currentValue"] as? String ?? str(dict(opened["models"])["currentModelId"])
            let model = provider == .go ? try GoModel.resolve(choice.model) : (choice.model.isEmpty ? fallback : choice.model)
            let sample = TurnMetrics.acpSample(dict(result["usage"]), model: model, tokens: tokens)
            emit(.usage(UsageReading(tokens: tokens, samples: sample.map { [$0] })))
        }
    }

    private func verifyEffort(_ choice: Choice, applied: WireObject) throws {
        guard let effort = choice.effort else { return }
        let match = options(applied).first {
            str($0["category"]) == "thought_level" || ["effort", "thought_level", "variant"].contains(str($0["id"]))
        }
        guard match?["currentValue"] as? String == effort else {
            throw AgentFailure(message: "選択した推論の強さを確認できませんでした。モデルを選び直してください。")
        }
    }

    private func options(_ result: WireObject) -> [WireObject] {
        result["configOptions"] as? [WireObject] ?? []
    }

    private func setConfig(_ id: String, to value: String) throws -> WireObject {
        try wire.rpc("session/set_config_option", ["sessionId": sessionID, "configId": id, "value": value],
                     jsonRPC: true, receive: receive)
    }

    private func setAgyMode(_ mode: String, opened: WireObject) throws {
        let aliases = [
            "ask": ["default", "ask"], "accept-edits": ["accept-edits", "auto_edit"],
            "auto": ["auto"], "plan": ["plan"]
        ][mode] ?? []
        if let config = options(opened).first(where: {
            str($0["category"]) == "mode" || ["mode", "permissionMode"].contains(str($0["id"]))
        }) {
            let possible = (config["options"] as? [WireObject] ?? []).map { str($0["value"]) }
            if let value = aliases.first(where: possible.contains) {
                _ = try setConfig(str(config["id"]), to: value)
                return
            }
        }
        let modes = dict(opened["modes"])["availableModes"] as? [WireObject] ?? []
        if let value = aliases.first(where: { alias in modes.contains { str($0["id"]) == alias } }) {
            _ = try wire.rpc("session/set_mode", ["sessionId": sessionID, "modeId": value], jsonRPC: true, receive: receive)
            return
        }
        throw AgentFailure(message: "Antigravity が指定された実行モードを提供していません。")
    }

    private func receive(_ message: WireObject) {
        let method = str(message["method"])
        let params = dict(message["params"])
        if let id = message["id"], !method.isEmpty {
            let requested = str(params["sessionId"])
            if method == "session/request_permission" && receivingTurn && (requested == sessionID || children.active(requested)) {
                askPermission(id: id, params: params)
            } else {
                wire.reject(id, jsonRPC: true)
            }
            return
        }
        if receivingTurn && children.acp(method, params, root: sessionID, provider: provider) { return }
        guard method == "session/update", receivingTurn, str(params["sessionId"]) == sessionID else { return }
        let update = dict(params["update"])
        switch str(update["sessionUpdate"]) {
        case "agent_message_chunk":
            let content = dict(update["content"])
            if str(content["type"]) == "text" { emit(.text(str(content["text"]))) }
        case "usage_update":
            guard dict(update["_meta"])["opencode/child-session"] == nil,
                  let tokens = TurnMetrics.acpContext(update) else { return }
            context = tokens
            emit(.usage(UsageReading(tokens: tokens)))
        case "tool_call":
            emit(.tool("開始  " + str(update["title"])))
        case "tool_call_update":
            let status = str(update["status"])
            if status == "failed" || status == "completed" {
                let detail = str(update["title"])
                emit(.tool("\(status)  " + (detail.isEmpty ? str(update["toolCallId"]) : detail)))
            }
        default:
            break
        }
    }

    private func askPermission(id: Any, params: WireObject) {
        let options = (params["options"] as? [WireObject] ?? []).filter {
            !str($0["name"]).isEmpty && !str($0["optionId"]).isEmpty
        }
        let wire = self.wire
        guard !options.isEmpty else {
            wire.answer(id, ["outcome": ["outcome": "cancelled"]], jsonRPC: true)
            return
        }
        let tool = dict(params["toolCall"])
        let title = children.label(str(params["sessionId"])) + str(tool["title"])
        let detail = tool["rawInput"].flatMap { try? wireString(dict($0)) } ?? ""
        let approval = WireApproval()
        emit(.approval(title + "\n" + detail, options.map { str($0["name"]) }, { index in
            approval.reply {
                var outcome = ["outcome": "cancelled"]
                if let index, options.indices.contains(index) {
                    outcome = ["outcome": "selected", "optionId": str(options[index]["optionId"])]
                }
                wire.answer(id, ["outcome": outcome], jsonRPC: true)
            }
        }))
    }
}
