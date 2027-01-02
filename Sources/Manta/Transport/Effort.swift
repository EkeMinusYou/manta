import Foundation

enum Effort {
  static func label(_ id: String) -> String {
    if id == "xhigh" { return "XHigh" }
    return id.prefix(1).uppercased() + id.dropFirst()
  }

  static func valid(_ id: String) -> Bool {
    id.range(of: #"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$"#, options: .regularExpression) != nil
  }

  static func levels(_ raw: [String]) -> [String] {
    var seen = Set<String>()
    return raw.filter { valid($0) && seen.insert($0).inserted }
  }

  static func validate(_ choice: Choice, provider: Provider) throws {
    if let effort = choice.effort, !valid(effort) || (provider == .agy && choice.model.isEmpty) {
      throw MantaError("モデルと推論の強さを選び直してください。")
    }
  }

  // Only combine actual siblings. A standalone model can legitimately end in "-high".
  static func families(_ models: [AgentModel]) -> [AgentModel] {
    let order = ["minimal", "low", "medium", "high", "xhigh", "max"]
    var groups = [String: [String]]()
    let ids = Set(models.map(\.id))
    for model in models {
      guard let level = order.first(where: { model.id.hasSuffix("-" + $0) }) else { continue }
      let family = String(model.id.dropLast(level.count + 1))
      guard !family.isEmpty, !ids.contains(family) else { continue }
      groups[family, default: []].append(level)
    }
    var seen = Set<String>()
    return models.compactMap { model in
      guard let split = model.id.lastIndex(of: "-") else { return model }
      let key = String(model.id[..<split])
      let level = String(model.id[model.id.index(after: split)...])
      guard let values = groups[key], values.count > 1, values.contains(level) else { return model }
      guard seen.insert(key).inserted else { return nil }
      let suffix = " (" + label(level) + ")"
      let title = model.title.lowercased().hasSuffix(suffix.lowercased())
        ? String(model.title.dropLast(suffix.count)) : key
      return AgentModel(id: key, title: title, efforts: order.filter(values.contains))
    }
  }
}

// OpenCode's flat listing has no variant names. Ask a private v2 server for the
// matching Go metadata without creating a chat, using the same account settings.
enum GoVariants {
  static func parse(_ data: Data) throws -> [String: [String]] {
    struct Reply: Decodable {
      struct Row: Decodable {
        struct Variant: Decodable { let id: String }
        let providerID: String
        let id: String
        let variants: [Variant]?
        let enabled: Bool?
      }
      let data: [Row]
    }
    var result = [String: [String]]()
    for row in try JSONDecoder().decode(Reply.self, from: data).data
      where row.providerID == "opencode-go" && row.enabled != false {
      result["opencode-go/" + row.id] = Effort.levels(row.variants?.map(\.id) ?? [])
    }
    return result
  }

  static func read(executable: URL, directory: URL, environment: [String: String],
                   expected: Set<String>) throws -> [String: [String]] {
    guard !expected.isEmpty else { return [:] }
    var env = environment
    env["OPENCODE_PASSWORD"] = UUID().uuidString + UUID().uuidString
    env["OPENCODE_DISABLE_SHARE"] = "1"
    let server = Process()
    server.currentDirectoryURL = directory
    server.executableURL = executable
    server.arguments = ["serve", "--stdio", "--hostname", "127.0.0.1", "--port", "0"]
    server.environment = env
    let wire = AgentWire(process: server)
    defer { wire.close() }
    return try CLIProbe.withProcess(server) { _ in
      let hello = try wire.read(until: Date().addingTimeInterval(5))
      guard let address = hello["url"] as? String,
            address.range(of: #"^http://127\.0\.0\.1:[0-9]{1,5}/?$"#, options: .regularExpression) != nil
      else { return [:] }
      // The server advertises its endpoint before provider discovery completes.
      let deadline = Date().addingTimeInterval(8)
      var result = [String: [String]]()
      repeat {
        try Task.checkCancellation()
        Thread.sleep(forTimeInterval: 0.35)
        guard server.isRunning else { break }
        let client = Process()
        client.currentDirectoryURL = directory
        client.executableURL = executable
        client.environment = env
        client.arguments = ["api", "--server", address, "GET", "/api/model"]
        let (data, status) = try IdentityProbe.read(client, seconds: 4)
        guard status == 0 else { break }
        result = try parse(data)
        if expected.isSubset(of: result.keys) { break }
      } while Date() < deadline
      return result
    }
  }
}
