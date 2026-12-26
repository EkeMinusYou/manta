import Foundation

extension MCPServer {
  var canMove: Bool {
    // URL resource values may still describe a file replaced since discovery.
    let type = try? FileManager.default.attributesOfItem(atPath: file.path)[.type] as? FileAttributeType
    return !unsupported && type == .typeRegular
  }

  func matches(_ other: MCPServer) -> Bool {
    !unsupported && !other.unsupported && name == other.name && command == other.command
      && arguments == other.arguments && url == other.url
  }

  func move(to destination: URL, codex: URL?) throws {
    let changed = MantaError("元の設定が変更されています。再読み込みしてからやり直してください。")
    guard canMove, file.resolvingSymlinksInPath().path != destination.resolvingSymlinksInPath().path,
          (try? destination.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) != true else {
      throw MantaError("リンクや同じファイルへの移動はできません。")
    }
    let original = try Data(contentsOf: file)
    guard try Self.read(file, native: native, codex: codex).contains(where: matches) else { throw changed }
    let edited = try file.pathExtension == "toml"
      ? removingFromCodex(original, executable: codex) : removingFromJSON(original)
    let existing = try Self.read(destination, native: false, codex: nil).first { $0.name == name }
    guard existing.map(matches) ?? true else {
      throw MantaError("共通に同名の別の設定があります。元の設定は残しました。")
    }
    if existing == nil { try share(to: destination) }
    // Never remove the original unless the saved definition can be read back unchanged.
    guard try Self.read(destination, native: false, codex: nil).contains(where: matches),
          canMove, try Data(contentsOf: file) == original else { throw changed }
    try edited.write(to: file, options: .atomic)
  }

  private func removingFromCodex(_ original: Data, executable: URL?) throws -> Data {
    guard let executable else { throw MantaError("Codex が見つかりません。") }
    let fm = FileManager.default
    let scratch = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try fm.createDirectory(at: scratch, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    defer { try? fm.removeItem(at: scratch) }
    let copy = scratch.appendingPathComponent("config.toml")
    try original.write(to: copy)
    let process = Process()
    process.executableURL = executable
    process.arguments = ["mcp", "remove", name]
    process.environment = ["HOME": scratch.path, "CODEX_HOME": scratch.path, "PATH": Workspace.searchPath]
    process.currentDirectoryURL = scratch
    let (_, status) = try IdentityProbe.read(process)
    let edited = try Data(contentsOf: copy)
    guard status == 0, edited != original,
          try !Self.read(copy, native: false, codex: executable).contains(where: { $0.name == name }) else {
      throw MantaError("Codex の設定からこの接続だけを取り除けませんでした。")
    }
    return edited
  }

  private func removingFromJSON(_ original: Data) throws -> Data {
    // Preserve JSONC comments, credentials and formatting outside the selected member.
    let failure = MantaError("対象の MCP だけを取り除けません。元の設定は変更していません。")
    guard var root = try JSONSerialization.jsonObject(with: original, options: .json5Allowed) as? WireObject,
          let text = String(data: original, encoding: .utf8) else { throw failure }
    let key = root["mcpServers"] == nil ? "mcp" : "mcpServers"
    var entries = dict(root[key])
    guard entries.removeValue(forKey: name) != nil else { throw failure }
    root[key] = entries
    let pattern = #"(?s)//[^\r\n]*|/\*.*?\*/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\w-]+|[^\s]"#
    let tokens = try NSRegularExpression(pattern: pattern)
      .matches(in: text, range: NSRange(text.startIndex..., in: text))
      .compactMap { Range($0.range, in: text).map { text[$0] } }
      .filter { !$0.hasPrefix("//") && !$0.hasPrefix("/*") }
    for i in tokens.indices where tokens[i] == name || tokens[i] == "\"\(name)\"" || tokens[i] == "'\(name)'" {
      guard i + 2 < tokens.count, tokens[i + 1] == ":", tokens[i + 2] == "{" else { continue }
      var depth = 0
      for j in (i + 2)..<tokens.count {
        if tokens[j] == "{" { depth += 1 }
        if tokens[j] == "}" { depth -= 1 }
        guard depth == 0 else { continue }
        let trailing = j + 1 < tokens.count && tokens[j + 1] == ","
        let first = !trailing && i > 0 && tokens[i - 1] == "," ? i - 1 : i
        let last = trailing ? j + 1 : j
        var output = text
        output.removeSubrange(tokens[first].startIndex..<tokens[last].endIndex)
        let bytes = Data(output.utf8)
        if let check = try? JSONSerialization.jsonObject(with: bytes, options: .json5Allowed) as? NSDictionary,
           check.isEqual(to: root) { return bytes }
        break
      }
    }
    throw failure
  }
}
