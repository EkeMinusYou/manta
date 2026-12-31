import Foundation

struct ClaudeTurn {
    let wire: AgentWire
    let emit: (AgentEvent) -> Void

    func run(prompt: String, images: [PromptImage] = []) throws {
        var content: Any = prompt
        if !images.isEmpty {
            var blocks: [WireObject] = []
            if !prompt.isEmpty { blocks.append(["type": "text", "text": prompt]) }
            blocks += try images.map {
                ["type": "image", "source": [
                    "type": "base64", "media_type": PromptImage.mimeType, "data": try $0.base64Data()
                ]]
            }
            content = blocks
        }

        let initID = UUID().uuidString
        try wire.write(["type": "control_request", "request_id": initID, "request": ["subtype": "initialize"]])
        let deadline = Date().addingTimeInterval(30)
        while true {
            let message = try wire.read(until: deadline)
            let response = dict(message["response"])
            guard response["request_id"] as? String == initID else {
                handleRequest(message)
                continue
            }
            guard str(response["subtype"]) == "success" else {
                throw AgentFailure(message: str(response["error"]))
            }
            break
        }

        wire.cancelWith(["type": "control_request", "request_id": UUID().uuidString,
                         "request": ["subtype": "interrupt"]])
        try wire.write(["type": "user", "message": ["role": "user", "content": content]])
        let children = ChildRegistry(emit)
        var streamed = false
        var sessionID: String?
        var model = ""
        while true {
            let message = try wire.read()
            if children.claude(message) { continue }
            let type = str(message["type"])
            if type == "system" { model = message["model"] as? String ?? model }
            if let id = message["session_id"] as? String, id != sessionID {
                sessionID = id
                emit(.session(id))
            }
            switch type {
            case "stream_event":
                let event = dict(message["event"])
                if str(event["type"]) == "message_start" { streamed = false }
                let delta = dict(event["delta"])
                if str(delta["type"]) == "text_delta", let text = delta["text"] as? String {
                    streamed = true
                    emit(.text(text))
                }
            case "assistant":
                let assistant = dict(message["message"])
                model = assistant["model"] as? String ?? model
                for block in assistant["content"] as? [WireObject] ?? [] {
                    switch str(block["type"]) {
                    case "text" where !streamed:
                        emit(.text(str(block["text"])))
                    case "tool_use":
                        let input = dict(block["input"])
                        let detail = ["command", "file_path"].compactMap { input[$0] as? String }.first ?? ""
                        emit(.tool(str(block["name"]) + "  " + detail))
                    default:
                        break
                    }
                }
                streamed = false
            case "rate_limit_event":
                let windows = TurnMetrics.claudeWindows(dict(message["rate_limit_info"]))
                if !windows.isEmpty { emit(.usage(UsageReading(windows: windows))) }
            case "result":
                let tokens = TurnMetrics.claudeTokens(dict(message["usage"]))
                let samples = TurnMetrics.claudeSamples(message, model: model, tokens: tokens)
                if tokens != nil || !samples.isEmpty {
                    emit(.usage(UsageReading(tokens: tokens, samples: samples)))
                }
                if message["is_error"] as? Bool == true || str(message["subtype"]).hasPrefix("error") {
                    let detail = (message["errors"] as? [String])?.joined(separator: "\n") ?? str(message["result"])
                    throw AgentFailure(message: detail.isEmpty ? "Claude Code の実行が失敗しました。" : detail)
                }
                return
            default:
                let parent = str(message["parent_tool_use_id"])
                handleRequest(message, prefix: children.label(parent))
            }
        }
    }

    private func handleRequest(_ message: WireObject, prefix: String = "") {
        guard str(message["type"]) == "control_request",
              let id = message["request_id"] as? String else { return }
        let request = dict(message["request"])
        let name = str(request["tool_name"])
        let input = dict(request["input"])
        let toolUseID = str(request["tool_use_id"])
        guard str(request["subtype"]) == "can_use_tool" else {
            try? wire.write([
                "type": "control_response",
                "response": ["subtype": "error", "request_id": id, "error": "Unsupported Claude Code request"]
            ])
            return
        }

        func answer(_ payload: WireObject) {
            var payload = payload
            payload["toolUseID"] = toolUseID
            try? wire.write([
                "type": "control_response",
                "response": ["subtype": "success", "request_id": id, "response": payload]
            ])
        }

        if name == "AskUserQuestion" {
            let questions = input["questions"] as? [WireObject] ?? []
            ask(questions, prefix: prefix) { answers in
                guard let answers else { answer(["behavior": "deny", "message": "No answer selected"]); return }
                var updated = input
                updated["answers"] = answers
                answer(["behavior": "allow", "updatedInput": updated])
            }
            return
        }

        let detail = (try? wireString(input)) ?? ""
        let approval = WireApproval()
        emit(.approval(prefix + "\(name)\n\(detail)", ["今回のみ許可", "拒否"], { index in
            approval.reply {
                if index == 0 { answer(["behavior": "allow", "updatedInput": input]) }
                else { answer(["behavior": "deny", "message": "The user declined the request."]) }
            }
        }))
    }

    private func ask(_ questions: [WireObject], prefix: String, answers: [String: String] = [:],
                     done: @escaping ([String: String]?) -> Void) {
        guard let question = questions.first else { done(answers); return }
        let title = str(question["question"])
        let labels = (question["options"] as? [WireObject] ?? []).map { str($0["label"]) }
        let approval = WireApproval()
        emit(.approval(prefix + title, labels + ["スキップ"], { index in
            approval.reply {
                guard let index, labels.indices.contains(index) else { done(nil); return }
                var collected = answers
                collected[title] = labels[index]
                ask(Array(questions.dropFirst()), prefix: prefix, answers: collected, done: done)
            }
        }))
    }
}
