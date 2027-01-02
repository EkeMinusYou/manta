import Foundation

final class CodexTurn {
    private let wire: AgentWire
    private let authentication: CodexAuthentication?
    private let emit: (AgentEvent) -> Void
    private lazy var children = ChildRegistry(emit)
    private var threadID = ""
    private var meter = CodexMeter()
    private var turnID: String?
    private var completion: WireObject?
    private var streamedItems: Set<String> = []

    init(wire: AgentWire, authentication: CodexAuthentication? = nil, emit: @escaping (AgentEvent) -> Void) {
        self.wire = wire
        self.authentication = authentication
        self.emit = emit
    }

    func run(cwd: URL, choice: Choice, session: String?, prompt: String, images: [PromptImage] = [], servers: [MCPServer] = []) throws {
        try CodexAuthentication.initialize(wire, authentication: authentication)
        let sandbox = choice.mode.isEmpty ? "workspace-write" : choice.mode
        var params: WireObject = [
            "cwd": cwd.path, "sandbox": sandbox, "approvalPolicy": sandbox == "danger-full-access" ? "never" : "on-request"
        ]
        if !choice.model.isEmpty { params["model"] = choice.model }
        if !servers.isEmpty {
            var definitions = WireObject()
            for server in servers {
                var entry = server.definition
                entry["type"] = nil
                definitions[server.name] = entry
            }
            params["config"] = ["mcp_servers": definitions]
        }
        let opened: WireObject
        if let session {
            params["threadId"] = session
            opened = try wire.rpc("thread/resume", params, jsonRPC: false, receive: receive)
        } else {
            opened = try wire.rpc("thread/start", params, jsonRPC: false, receive: receive)
        }
        threadID = str(dict(opened["thread"])["id"])
        meter.model = opened["model"] as? String ?? choice.model
        guard !threadID.isEmpty else { throw AgentFailure(message: "Codex がスレッド ID を返しませんでした。") }
        emit(.session(threadID))
        var input: [WireObject] = []
        if !prompt.isEmpty || images.isEmpty {
            input.append(["type": "text", "text": prompt, "text_elements": []])
        }
        input += images.map { ["type": "localImage", "path": $0.url.path] }
        var turn: WireObject = ["threadId": threadID, "input": input]
        if let effort = choice.effort { turn["effort"] = effort }
        let started = try wire.rpc("turn/start", turn,
                                   jsonRPC: false, timeout: nil, receive: receive)
        recordTurnID(str(dict(started["turn"])["id"]))
        while completion == nil {
            try receive(wire.read())
        }
        if let completion, str(completion["status"]) != "completed" {
            let detail = str(dict(completion["error"])["message"])
            throw AgentFailure(message: detail.isEmpty ? "Codex のターンが完了しませんでした。" : detail)
        }
    }

    private func receive(_ message: WireObject) throws {
        if let id = message["id"] as? String, id.hasPrefix("steer/"), message["method"] == nil {
            emit(.steerResponse(id, message["error"] == nil && dict(message["result"])["turnId"] as? String == turnID))
            return
        }
        if try authentication?.receive(message, wire: wire) == true { return }
        let method = str(message["method"])
        let params = dict(message["params"])
        if let id = message["id"], !method.isEmpty {
            answerRequest(id: id, method: method, params: params)
            return
        }
        children.codex(method, params, root: threadID)
        if let requestedThread = params["threadId"] as? String, requestedThread != threadID { return }
        switch method {
        case "account/rateLimits/updated":
            let usage = UsageReading.codex(params)
            if !usage.windows.isEmpty { emit(.usage(usage)) }
        case "thread/tokenUsage/updated":
            guard params["threadId"] as? String == threadID,
                  let turnID, params["turnId"] as? String == turnID else { return }
            if let reading = meter.reading(dict(params["tokenUsage"])) {
                emit(.usage(reading))
            }
        case "turn/started":
            recordTurnID(str(dict(params["turn"])["id"]))
        case "item/agentMessage/delta":
            streamedItems.insert(str(params["itemId"]))
            emit(.text(str(params["delta"])))
        case "item/started", "item/completed":
            let item = dict(params["item"])
            let type = str(item["type"])
            if type == "agentMessage" {
                if method == "item/completed" && !streamedItems.contains(str(item["id"])) {
                    emit(.text(str(item["text"])))
                }
            } else if ["commandExecution", "fileChange", "mcpToolCall", "dynamicToolCall", "webSearch"].contains(type) {
                let detail = ["command", "tool", "query"].compactMap { item[$0] as? String }.first ?? type
                let status = method == "item/started" ? "開始" : str(item["status"])
                emit(.tool("\(status)  \(detail)"))
            }
        case "turn/completed":
            completion = dict(params["turn"])
        default:
            break
        }
    }

    private func recordTurnID(_ turnID: String) {
        guard !turnID.isEmpty else { return }
        self.turnID = turnID
        emit(.steerReady { [weak wire, threadID, emit] id, text in
            DispatchQueue.global(qos: .userInitiated).async {
                do {
                    guard let wire else { throw CancellationError() }
                    try wire.write(["id": id, "method": "turn/steer", "params": [
                        "threadId": threadID, "expectedTurnId": turnID,
                        "input": [["type": "text", "text": text, "text_elements": []] as WireObject]
                    ] as WireObject])
                } catch { emit(.steerResponse(id, false)) }
            }
        })
        wire.cancelWith(["id": Int32.max, "method": "turn/interrupt", "params": ["threadId": threadID, "turnId": turnID]])
    }

    private func answerRequest(id: Any, method: String, params: WireObject) {
        if let requestedThread = params["threadId"] as? String, requestedThread != threadID, !children.active(requestedThread) {
            wire.reject(id, jsonRPC: false)
            return
        }
        let wire = self.wire
        let prefix = children.label(str(params["threadId"]))
        let detail = prefix + ((try? wireString(params)) ?? "")
        switch method {
        case "item/commandExecution/requestApproval", "item/fileChange/requestApproval":
            let offered: [String]
            if let raw = params["availableDecisions"], !(raw is NSNull) {
                offered = (raw as? [Any] ?? []).compactMap { $0 as? String }
            } else {
                offered = ["accept", "acceptForSession", "decline", "cancel"]
            }
            let labels = ["accept": "今回のみ許可", "acceptForSession": "このセッションで許可", "decline": "拒否", "cancel": "中止"]
            let decisions = offered.filter { labels[$0] != nil }
            guard !decisions.isEmpty else {
                wire.reject(id, jsonRPC: false)
                return
            }
            let approval = WireApproval()
            emit(.approval(detail, decisions.map { labels[$0]! }, { index in
                approval.reply {
                    let decision = index.flatMap { decisions.indices.contains($0) ? decisions[$0] : nil }
                        ?? (decisions.contains("cancel") ? "cancel" : "decline")
                    wire.answer(id, ["decision": decision], jsonRPC: false)
                }
            }))
        case "item/permissions/requestApproval":
            let requested = dict(params["permissions"])
            let approval = WireApproval()
            emit(.approval(detail, ["このターンで許可", "拒否"], { index in
                approval.reply {
                    wire.answer(id, ["permissions": index == 0 ? requested : [:], "scope": "turn"], jsonRPC: false)
                }
            }))
        case "item/tool/requestUserInput":
            let questions = params["questions"] as? [WireObject] ?? []
            answerQuestions(questions, prefix: prefix) { answers in
                wire.answer(id, ["answers": answers], jsonRPC: false)
            }
        case "mcpServer/elicitation/request":
            let isToolApproval = str(dict(params["_meta"])["codex_approval_kind"]) == "mcp_tool_call"
            let approval = WireApproval()
            emit(.approval(detail, isToolApproval ? ["許可", "拒否"] : ["閉じる"], { index in
                approval.reply {
                    wire.answer(id, ["action": isToolApproval && index == 0 ? "accept" : "decline", "content": NSNull()], jsonRPC: false)
                }
            }))
        default:
            wire.reject(id, jsonRPC: false)
        }
    }

    private func answerQuestions(_ questions: [WireObject],
                                 prefix: String, answers: [String: WireObject] = [:],
                                 done: @escaping ([String: WireObject]) -> Void) {
        guard let question = questions.first else { done(answers); return }
        let labels = (question["options"] as? [WireObject] ?? []).map { str($0["label"]) }
        let approval = WireApproval()
        emit(.approval(prefix + str(question["question"]), labels + ["スキップ"], { index in
            approval.reply {
                var collected = answers
                let answer = index.flatMap { labels.indices.contains($0) ? labels[$0] : nil }
                collected[str(question["id"])] = ["answers": answer.map { [$0] } ?? []]
                self.answerQuestions(Array(questions.dropFirst()), prefix: prefix, answers: collected, done: done)
            }
        }))
    }
}
