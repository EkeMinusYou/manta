import Foundation

struct AgentModel: Equatable, Identifiable, Sendable {
  let id: String
  let title: String
  var isDefault = false
  var efforts: [String] = []
  var missingEfforts = false
}

enum ModelCatalog {
  static func read(_ account: Account, home: URL, executable: URL) throws -> [AgentModel] {
    let directory = try CLIProbe.accountDirectory(account, home: home)
    var env = AgentRun.environment(account, home: home)
    env["SSH_AUTH_SOCK"] = nil
    env["NO_COLOR"] = "1"
    env["DISABLE_AUTOUPDATER"] = "1"
    env["DISABLE_TELEMETRY"] = "1"
    if account.provider != .claude { env["HOME"] = directory.path }
    if account.provider != .codex {
      try account.link?.configure(account.provider, executable: executable, environment: &env)
    }
    let process = Process()
    process.currentDirectoryURL = directory
    process.executableURL = executable
    let models: [AgentModel]
    do {
      switch account.provider {
      case .codex, .claude:
        process.environment = env
        if account.provider == .codex {
          process.arguments = CodexAuthentication.arguments(linked: account.link != nil)
        } else {
          process.arguments = [
            "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
            "--restricted", "--strict-mcp-config", "--settings", #"{"disableAllHooks":true}"#,
            "--tools", "", "--no-session-persistence"
          ]
        }
        let wire = AgentWire(process: process)
        defer { wire.close() }
        models = try CLIProbe.withProcess(process) { _ in
          if account.provider == .claude { return try claude(wire) }
          let auth = account.link.map { CodexAuthentication(source: $0.codexTokens) }
          return try codex(wire, auth: auth)
        }
      case .agy, .go:
        if account.provider == .go {
          env["OPENCODE_CONFIG_CONTENT"] = try wireString(GoModel.configuration())
          process.arguments = ["models", "--standalone"]
        } else {
          if account.link == nil { try Workspace.requireAgyKeychain(home: directory) }
          process.arguments = ["models"]
        }
        process.environment = env
        let (output, status) = try IdentityProbe.read(process, seconds: 15)
        guard status == 0 else { throw unavailable(account) }
        let rows = listing(String(decoding: output, as: UTF8.self), provider: account.provider)
        if account.provider == .go {
          try account.link?.verifyOpenCode()
          let metadata = try? GoVariants.read(executable: executable, directory: directory, environment: env,
                                              expected: Set(rows.map(\.id)))
          try account.link?.verifyOpenCode()
          models = rows.map { row in
            var model = row
            model.efforts = metadata?[row.id] ?? []
            model.missingEfforts = metadata?[row.id] == nil
            return model
          }
        } else {
          models = Effort.families(rows)
        }
      }
    } catch let error as CodexAuthentication.Failure {
      throw error
    } catch {
      // Provider errors may contain account metadata or raw protocol responses.
      throw unavailable(account)
    }
    var ids = Set<String>()
    let choices = models.filter {
      !$0.id.isEmpty && $0.id.utf8.count <= 256 &&
        $0.id.rangeOfCharacter(from: .controlCharacters) == nil && ids.insert($0.id).inserted
    }
    guard !choices.isEmpty else { throw unavailable(account) }
    return choices
  }

  static func unavailable(_ account: Account) -> MantaError {
    MantaError("\(account.provider.title) のモデルを取得できません。CLI のログイン状態を確認してください。")
  }

  static func listing(_ text: String, provider: Provider) -> [AgentModel] {
    text.split(whereSeparator: \.isNewline).compactMap { line in
      let fields = line.components(separatedBy: "\t").map { $0.trimmingCharacters(in: .whitespaces) }
      if provider == .go, fields.count == 1, !fields[0].isEmpty, let id = try? GoModel.resolve(fields[0]) {
        return AgentModel(id: id, title: String(id.dropFirst("opencode-go/".count)), isDefault: id == GoModel.standard)
      }
      guard provider == .agy, fields.count == 2, !fields[0].isEmpty, !fields[1].isEmpty else { return nil }
      return AgentModel(id: fields[0], title: fields[1])
    }
  }

  private static func codex(_ wire: AgentWire, auth: CodexAuthentication?) throws -> [AgentModel] {
    try CodexAuthentication.initialize(wire, authentication: auth, timeout: 8)
    var params: WireObject = ["includeHidden": false]
    var seen = Set<String>()
    var models = [AgentModel]()
    repeat {
      try Task.checkCancellation()
      let response = try wire.rpc("model/list", params, jsonRPC: false, timeout: 12) { message in
        _ = try auth?.receive(message, wire: wire)
      }
      for row in response["data"] as? [WireObject] ?? [] where row["hidden"] as? Bool != true {
        let id = row["model"] as? String ?? str(row["id"])
        let levels = (row["supportedReasoningEfforts"] as? [WireObject] ?? []).compactMap { $0["reasoningEffort"] as? String }
        models.append(AgentModel(id: id, title: row["displayName"] as? String ?? id,
                                 isDefault: row["isDefault"] as? Bool == true, efforts: Effort.levels(levels)))
      }
      guard let cursor = response["nextCursor"] as? String, !cursor.isEmpty else { break }
      guard seen.insert(cursor).inserted, seen.count < 32 else { throw MantaError("モデル一覧が不正です。") }
      params["cursor"] = cursor
    } while true
    return models
  }

  private static func claude(_ wire: AgentWire) throws -> [AgentModel] {
    let id = UUID().uuidString
    try wire.write(["type": "control_request", "request_id": id, "request": ["subtype": "initialize"]])
    let deadline = Date().addingTimeInterval(15)
    while true {
      try Task.checkCancellation()
      let response = dict(try wire.read(until: deadline)["response"])
      guard response["request_id"] as? String == id else { continue }
      guard str(response["subtype"]) == "success" else { return [] }
      let data = dict(response["response"])
      return (data["models"] as? [WireObject] ?? []).compactMap { row in
        let value = str(row["value"])
        let levels = row["supportsEffort"] as? Bool == false ? [] : Effort.levels(row["supportedEffortLevels"] as? [String] ?? [])
        if value == "default" {
          let resolved = str(row["resolvedModel"])
          return AgentModel(id: value, title: resolved.isEmpty ? "既定" : resolved, isDefault: true, efforts: levels)
        }
        return AgentModel(id: value, title: row["displayName"] as? String ?? value, efforts: levels)
      }
    }
  }
}
