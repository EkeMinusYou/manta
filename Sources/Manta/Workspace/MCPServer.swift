import Foundation

struct MCPServer: Identifiable, Sendable {
  let name: String
  let file: URL
  let native: Bool
  let command: String?
  let arguments: [String]
  let url: String?
  let unsupported: Bool
  var id: String { file.path + "#" + name }
  var detail: String { command.map { ([$0] + arguments).joined(separator: " ") } ?? url ?? "" }

  init(name: String, file: URL, native: Bool, entry: WireObject) {
    self.name = name
    self.file = file
    self.native = native
    let tokens = entry["command"] as? [String]
    command = tokens?.first ?? entry["command"] as? String
    arguments = tokens.map { Array($0.dropFirst()) } ?? entry["args"] as? [String] ?? []
    url = (entry["url"] ?? entry["serverUrl"] ?? entry["httpUrl"]) as? String
    let endpoint = url.flatMap { URLComponents(string: $0) }
    let safeURL = endpoint?.scheme == "https" && endpoint?.host != nil && endpoint?.query == nil
      && endpoint?.user == nil && endpoint?.password == nil && endpoint?.fragment == nil
    let extra = entry.filter { key, value in
      !["args", "command", "url", "serverUrl", "httpUrl", "type", "enabled", "disabled"].contains(key)
        && !(value is NSNull) && (value as? [Any])?.isEmpty != true && (value as? WireObject)?.isEmpty != true
    }
    let sensitive = (arguments + [url ?? "", command ?? ""]).contains {
      $0.range(of: #"(?i)(token|password|secret|auth|api[-_]?key|bearer|://.+[?@]|\$\{|[a-z0-9_-]{40,})"#,
               options: .regularExpression) != nil
    }
    unsupported = !extra.isEmpty || sensitive || entry["enabled"] as? Bool == false
      || entry["disabled"] as? Bool == true || !["", "stdio", "local", "http", "remote", "streamable_http"].contains(str(entry["type"]))
      || (entry["args"] != nil && !(entry["args"] is [String]))
      || (url == nil ? (command ?? "").isEmpty : (!safeURL || command != nil))
  }

  var definition: WireObject {
    if let command { return ["command": command, "args": arguments] }
    return ["type": "http", "url": url ?? ""]
  }

  func share(to destination: URL) throws {
    guard !unsupported else { throw MantaError("固有の設定を含む MCP はコピーできません。") }
    let fm = FileManager.default
    if (try? destination.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) == true {
      throw MantaError("共通 MCP のリンク先は上書きしません。")
    }
    try fm.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
    var root = WireObject()
    if fm.fileExists(atPath: destination.path) {
      guard let data = try JSONSerialization.jsonObject(with: Data(contentsOf: destination)) as? WireObject,
            data["mcpServers"] is WireObject else { throw MantaError("共通 MCP の形式を確認してください。") }
      root = data
    }
    var servers = dict(root["mcpServers"])
    guard servers[name] == nil else { throw MantaError("同名の MCP がすでにあります。") }
    servers[name] = definition
    root["mcpServers"] = servers
    try JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted, .sortedKeys])
      .write(to: destination, options: .atomic)
  }

  static func read(_ file: URL, native: Bool, codex: URL?) throws -> [Self] {
    guard FileManager.default.fileExists(atPath: file.path) else { return [] }
    let entries: WireObject
    if file.pathExtension == "toml" {
      guard let codex else { throw MantaError("Codex が見つかりません。") }
      let process = Process()
      process.executableURL = codex
      process.arguments = ["mcp", "list", "--json"]
      let root = file.deletingLastPathComponent()
      process.currentDirectoryURL = root
      process.environment = ["CODEX_HOME": root.path, "PATH": Workspace.searchPath,
                             "HOME": FileManager.default.homeDirectoryForCurrentUser.path]
      let (data, status) = try IdentityProbe.read(process)
      guard status == 0, let rows = try JSONSerialization.jsonObject(with: data) as? [WireObject] else {
        throw MantaError("Codex の MCP を読み込めません。")
      }
      var table = WireObject()
      for row in rows {
        var entry = dict(row["transport"])
        entry["enabled"] = row["enabled"]
        table[str(row["name"])] = entry
      }
      entries = table
    } else {
      let data = try Data(contentsOf: file)
      let json = try JSONSerialization.jsonObject(with: data, options: .json5Allowed)
      let root = dict(json)
      if file.lastPathComponent == "mcp.json" && !(root["mcpServers"] is WireObject) {
        throw MantaError("mcpServers が見つかりません。")
      }
      entries = dict(root["mcpServers"] ?? root["mcp"])
    }
    return entries.keys.sorted().compactMap { name in
      guard name.range(of: #"^[a-zA-Z0-9_-]{1,128}\z"#, options: .regularExpression) != nil else { return nil }
      return Self(name: name, file: file, native: native, entry: dict(entries[name]))
    }
  }
}

extension AgentResources {
  func servers(codex: URL?, problems: inout [String], includeCommon: Bool = true) -> [MCPServer] {
    var result = [MCPServer]()
    for (file, native) in mcpFiles where includeCommon || file != commonMCP {
      do { result += try MCPServer.read(file, native: native, codex: codex) }
      catch { problems.append("読み込めませんでした。\n" + file.path) }
    }
    return result
  }

  func selectedServers(_ prefs: ResourcePreferences, executable: URL) throws -> [MCPServer] {
    let files = mcpFiles.filter { !$0.1 }.map { $0.0 }
    let ids = prefs.enabledServers.filter { id in files.contains { id.hasPrefix($0.path + "#") } }
    guard !ids.isEmpty else { return [] }
    var problems: [String] = []
    let available = servers(codex: account?.provider == .codex ? executable : nil, problems: &problems)
    let selected = available.filter { ids.contains($0.id) && !$0.unsupported && !$0.native }
    let nativeNames = Set(available.filter(\.native).map(\.name))
    let allNames = selected.map(\.name)
    guard problems.isEmpty, selected.count == ids.count, Set(allNames).count == allNames.count else {
      throw MantaError("MCP の設定が変更されたか、名前が重複しています。「設定」→「MCP」で確認してください。")
    }
    return selected.filter { !nativeNames.contains($0.name) }
  }
}
