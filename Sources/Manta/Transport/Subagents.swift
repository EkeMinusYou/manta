import Foundation

struct NativeChild: Identifiable, Codable, Hashable {
  enum State: String, Codable {
    case running = "実行中", completed = "完了", failed = "失敗", stopped = "中断", unknown = "終了未確認"
  }
  let id: String
  var name: String
  var state: State = .running
  var activity = ""
  var tokens: Int?
  var depth = 1

  static func subtotal(_ rows: [Self]) -> Int? {
    let counts = rows.compactMap(\.tokens)
    guard !counts.isEmpty else { return nil }
    var total = 0
    for count in counts {
      guard count >= 0, total <= Int.max - count else { return nil }
      total += count
    }
    return total
  }
}

// One registry per transport invocation. Only protocol metadata establishes membership.
final class ChildRegistry {
  private var rows = [String: NativeChild]()
  private var tasks = [String: String]()
  private let emit: (AgentEvent) -> Void
  init(_ emit: @escaping (AgentEvent) -> Void) { self.emit = emit }

  func active(_ id: String) -> Bool { rows[id]?.state == .running }
  func label(_ id: String) -> String {
    rows[id].map { "サブエージェント · " + $0.name + "\n" } ?? ""
  }

  private func update(_ id: String, name: String = "", status: String = "", activity: String = "",
                      tokens: Any? = nil, parent: String = "", restart: Bool = false) {
    guard !id.isEmpty, id.utf8.count <= 512, rows[id] != nil || rows.count < 128 else { return }
    var row = rows[id] ?? NativeChild(id: id, name: "Agent \(rows.count + 1)",
                                     depth: (rows[parent]?.depth ?? 0) + 1)
    if !name.isEmpty { row.name = String(name.prefix(90)).components(separatedBy: .newlines).joined(separator: " ") }
    if restart { row.state = .running; row.activity = "" }
    if row.state == .running || row.state == .unknown {
      switch status {
      case "completed", "success": row.state = .completed
      case "failed", "errored", "error", "notFound": row.state = .failed
      case "interrupted", "stopped", "shutdown", "killed", "cancelled": row.state = .stopped
      default: break
      }
    }
    if !activity.isEmpty { row.activity = String(activity.prefix(120)) }
    if row.state != .running { row.activity = "" }
    // Notifications are snapshots and can be replayed. Never add them to the parent ledger.
    if let value = UsageReading.number(tokens), value >= 0, value < 1e13 {
      row.tokens = max(row.tokens ?? 0, Int(value))
    }
    guard row != rows[id] else { return }
    rows[id] = row
    emit(.child(row))
  }

  func codex(_ method: String, _ p: WireObject, root: String) {
    guard !root.isEmpty else { return }
    if method == "thread/started" {
      let thread = dict(p["thread"])
      let parent = str(thread["parentThreadId"])
      let id = str(thread["id"])
      guard id != root, parent == root || active(parent) else { return }
      update(id, name: str(thread["agentNickname"]), parent: parent)
      return
    }
    let sender = str(p["threadId"])
    guard sender == root || rows[sender] != nil else { return }
    let item = dict(p["item"])
    let type = str(item["type"])
    if method == "item/started" || method == "item/completed" {
      if type == "collabAgentToolCall", str(item["senderThreadId"]) == sender {
        guard sender == root || active(sender) else { return }
        let tool = str(item["tool"])
        let states = dict(item["agentsStates"])
        let receivers = item["receiverThreadIds"] as? [String] ?? []
        for id in Set(receivers + Array(states.keys)) where id != root && id != sender {
          let spawn = tool == "spawnAgent" && receivers.contains(id) && str(item["status"]) != "failed"
          guard spawn || rows[id] != nil else { continue }
          let status = str(dict(states[id])["status"])
          update(id, status: status, parent: sender,
                 restart: method == "item/started" && ["resumeAgent", "sendInput", "followupTask"].contains(tool))
        }
      } else if type == "subAgentActivity" {
        let id = str(item["agentThreadId"])
        let kind = str(item["kind"])
        guard sender == root || active(sender), id != root, kind == "started" || rows[id] != nil else { return }
        update(id, name: str(item["agentPath"]), status: kind, parent: sender)
      } else if sender != root && method == "item/started" {
        let operation = ["commandExecution": "コマンドを実行中", "fileChange": "ファイルを変更中",
                         "webSearch": "検索中", "agentMessage": "回答を作成中", "reasoning": "検討中"]
        update(sender, activity: operation[type] ?? str(item["tool"]))
      }
    } else if sender != root {
      switch method {
      case "turn/completed": update(sender, status: str(dict(p["turn"])["status"]))
      case "turn/started": update(sender, restart: true)
      case "thread/tokenUsage/updated":
        update(sender, tokens: dict(dict(p["tokenUsage"])["total"])["totalTokens"])
      default: break
      }
    }
  }

  // Consume child-only frames before the parent text/session decoder sees them.
  func claude(_ message: WireObject) -> Bool {
    let parent = str(message["parent_tool_use_id"])
    let type = str(message["type"])
    let blocks = dict(message["message"])["content"] as? [WireObject] ?? []
    if type == "assistant" || type == "user" {
      for block in blocks {
        if str(block["type"]) == "tool_use", ["Agent", "Task"].contains(str(block["name"])) {
          update(str(block["id"]), name: str(dict(block["input"])["description"]), parent: parent)
        } else if str(block["type"]) == "tool_result" {
          let id = str(block["tool_use_id"])
          let result = dict(message["tool_use_result"])
          if active(id), str(result["status"]) != "async_launched" {
            update(id, status: block["is_error"] as? Bool == true ? "failed" : "completed", tokens: result["totalTokens"])
          }
        } else if active(parent), str(block["type"]) == "tool_use" {
          update(parent, activity: str(block["name"]))
        }
      }
    }
    if type == "system" {
      let task = str(message["task_id"])
      let id = tasks[task] ?? str(message["tool_use_id"])
      let kind = str(message["subtype"])
      if kind == "task_started", !task.isEmpty, rows[id] != nil || str(message["task_type"]) == "local_agent" {
        let key = id.isEmpty ? task : id
        tasks[task] = key
        update(key, name: str(message["description"]), parent: parent)
      } else if rows[id] != nil && ["task_progress", "task_notification"].contains(kind) {
        update(id, status: str(message["status"]), activity: str(message["last_tool_name"]),
               tokens: dict(message["usage"])["total_tokens"])
      }
    }
    return !parent.isEmpty && type != "control_request"
  }

  func acp(_ method: String, _ p: WireObject, root: String, provider: Provider) -> Bool {
    let updateFrame = dict(p["update"])
    if method == "session/update", str(updateFrame["sessionUpdate"]) == "subagent_update" {
      let parent = str(p["sessionId"])
      let id = str(updateFrame["sessionId"])
      guard !root.isEmpty, id != root, parent == root || active(parent) else { return true }
      let state = dict(updateFrame["state"])
      let reason = str(state["stopReason"])
      let status = reason == "error" ? "failed" : reason == "cancelled" ? "stopped" :
        reason == "end_turn" ? "completed" : str(state["state"])
      update(id, name: str(updateFrame["title"]), status: status, parent: parent)
      return true
    }
    let meta = dict(updateFrame["_meta"])
    let tag = dict(meta["opencode/child-session"])
    let tagged = method == "session/update" && meta["opencode/child-session"] != nil
    let expected = provider == .go ? "opencode/session/child_update" : "antigravity/session/child_update"
    guard tagged || method == expected else { return false }
    guard !root.isEmpty, dict(p["_meta"])["isReplay"] as? Bool != true,
          str(p[tagged ? "sessionId" : "rootSessionId"]) == root else { return true }
    let id = tagged ? str(tag["id"]) : str(p["childSessionId"])
    let parent = tagged ? str(tag["parentID"]) : str(p["parentSessionId"])
    guard id != root, parent == root || active(parent) || (provider == .agy && !tagged && parent.isEmpty)
    else { return true }
    let title = tagged ? str(tag["title"]) : str(p["label"] ?? p["title"])
    update(id, name: title, status: str(p["state"] ?? p["status"]),
           activity: str(updateFrame["title"]), tokens: p["tokens"], parent: parent)
    return true
  }
}
