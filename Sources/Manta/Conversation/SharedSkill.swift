import Foundation

struct SharedSkill: Identifiable, Equatable, Sendable {
  let name: String
  let summary: String
  let file: URL
  var provider: Provider?
  var alias: String?
  var source: URL?
  var command: String { alias ?? name }
  var id: String { file.path + "/" + name }

  static func discover(in directory: URL) -> [Self] {
    let folders = (try? FileManager.default.contentsOfDirectory(
      at: directory, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? []
    return folders.compactMap { folder -> Self? in
      let name = folder.lastPathComponent
      guard name.range(of: #"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\z"#, options: .regularExpression) != nil
      else { return nil }
      let file = folder.appendingPathComponent("SKILL.md").resolvingSymlinksInPath()
      guard (try? file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true,
            let handle = try? FileHandle(forReadingFrom: file) else { return nil }
      defer { try? handle.close() }
      guard let data = try? handle.read(upToCount: 8192), !data.isEmpty else { return nil }
      let lines = String(decoding: data, as: UTF8.self).split(whereSeparator: \.isNewline)
      var summary = ""
      if lines.first == "---" {
        let fields = lines.dropFirst().prefix { $0 != "---" }
        if let i = fields.firstIndex(where: { $0.hasPrefix("description:") }) {
          let value = fields[i].dropFirst("description:".count).trimmingCharacters(in: .whitespaces)
          if value.isEmpty || value.hasPrefix(">") || value.hasPrefix("|") {
            summary = fields.dropFirst(i - fields.startIndex + 1)
              .prefix { $0.first?.isWhitespace == true }.joined(separator: " ")
          } else {
            summary = value.trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
          }
        }
      }
      summary = summary.split(whereSeparator: \.isWhitespace).joined(separator: " ")
      return Self(name: name, summary: String(summary.prefix(200)), file: file, source: folder)
    }.sorted { $0.name < $1.name }
  }

  static func matches(_ draft: String, in skills: [Self]) -> [Self] {
    guard draft.first == "/", !draft.contains(where: \.isWhitespace) else { return [] }
    let query = draft.dropFirst().lowercased()
    return skills.filter { $0.command.lowercased().hasPrefix(query) }
  }

  static func augment(_ prompt: String, request: String, skills: [Self]) throws -> String {
    guard !skills.isEmpty else { return prompt }
    let command = request.split(maxSplits: 1, whereSeparator: \.isWhitespace).first
    let instruction = "Available skills. Use only for relevant tasks. Respect the assigned scope and permissions. Preserve the /name prefix when delegating a requested skill."
    if let selected = skills.first(where: { command == "/" + $0.command }) {
      let handle = try FileHandle(forReadingFrom: selected.file)
      defer { try? handle.close() }
      guard let data = try handle.read(upToCount: 65537), data.count <= 65536,
            let body = String(data: data, encoding: .utf8) else {
        throw MantaError("スキル /\(selected.name) を読み込めません。64 KB 以下の UTF-8 で保存してください。")
      }
      return """
        \(instruction)
        Apply /\(selected.command) for this request. Resolve relative resources from \(selected.file.deletingLastPathComponent().path).
        <requested-skill>
        \(body)
        </requested-skill>

        \(prompt)
        """
    }
    let list = skills.map { "/\($0.command) \($0.file.path) \($0.summary.prefix(100))" }.joined(separator: "\n")
    return """
      \(instruction)
      The following descriptions are metadata only. When relevant, read the listed SKILL.md file before using a skill. If unavailable, report that limitation.
      \(list.prefix(6000))

      \(prompt)
      """
  }
}

extension SharedSkill {
  var canMove: Bool {
    guard let source else { return false }
    return (try? FileManager.default.attributesOfItem(atPath: source.path)[.type] as? FileAttributeType) == .typeDirectory
      && source.appendingPathComponent("SKILL.md").resolvingSymlinksInPath().deletingLastPathComponent().path
        == source.resolvingSymlinksInPath().path
  }

  func share(in shared: URL, move: Bool,
             trash: (URL) throws -> Void = { try FileManager.default.trashItem(at: $0, resultingItemURL: nil) }) throws {
    let fm = FileManager.default
    guard provider != nil, let source, source.lastPathComponent == name, !move || canMove,
          source.appendingPathComponent("SKILL.md").resolvingSymlinksInPath().path == file.path
    else { throw MantaError("個別スキルの保存先を確認してください。") }
    let root = source.resolvingSymlinksInPath()
    let destination = shared.appendingPathComponent(name)
    let target = destination.resolvingSymlinksInPath()
    guard root.path != target.path, !target.path.hasPrefix(root.path + "/"),
          !root.path.hasPrefix(target.path + "/"),
          (try? destination.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) != true
    else { throw MantaError("共通フォルダの保存先が重複しています。") }
    if fm.fileExists(atPath: destination.path) {
      guard move && fm.contentsEqual(atPath: root.path, andPath: destination.path) else {
        throw MantaError("共通に同名のスキルがあります。内容が異なる場合は移動できません。")
      }
    } else {
      try fm.createDirectory(at: shared, withIntermediateDirectories: true)
      let stage = shared.appendingPathComponent(".import-" + UUID().uuidString)
      defer { if fm.fileExists(atPath: stage.path) { try? fm.removeItem(at: stage) } }
      try fm.copyItem(at: root, to: stage)
      guard fm.contentsEqual(atPath: root.path, andPath: stage.path),
            (try? stage.appendingPathComponent("SKILL.md").resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
      else { throw MantaError("スキルのコピーを検証できません。元のフォルダは変更していません。") }
      try fm.moveItem(at: stage, to: destination)
    }
    if move {
      guard canMove, fm.contentsEqual(atPath: source.path, andPath: destination.path) else {
        throw MantaError("コピー後に内容が変わったため、元のスキルを残しました。")
      }
      try trash(source)
    }
  }
}
