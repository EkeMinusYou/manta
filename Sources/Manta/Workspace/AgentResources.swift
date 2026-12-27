import Foundation

struct ResourcePreferences: Codable, Sendable {
  var hiddenSkills: Set<String> = []
  var enabledServers: Set<String> = []
}

struct AgentResources: Sendable, Equatable {
  let shared: URL
  let account: Account?
  let home: URL
  let config: URL

  init(shared: URL, account: Account?, home: URL, config: URL? = nil) {
    self.shared = shared
    self.home = home
    self.account = account
    let defaultConfig = shared.deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent(".config")
    self.config = config ?? defaultConfig
  }

  var commonMCP: URL { shared.deletingLastPathComponent().appendingPathComponent("mcp.json") }

  var roots: [(URL, URL, Bool)] {
    guard let account else { return [] }
    let own = AgentRun.accountDirectory(account, home: home)
    let user = shared.deletingLastPathComponent().deletingLastPathComponent()
    let source = account.link?.directory
    func pair(_ base: URL, _ folder: String, _ file: String, _ native: Bool) -> (URL, URL, Bool) {
      (base.appendingPathComponent(folder), base.appendingPathComponent(file), native)
    }
    switch account.provider {
    case .codex:
      return [pair(own, "skills", "config.toml", true),
              pair(source ?? user.appendingPathComponent(".codex"), "skills", "config.toml", false)]
    case .claude:
      let cli = source ?? user.appendingPathComponent(".claude")
      let file = cli.standardizedFileURL.path == user.appendingPathComponent(".claude").path
        ? user.appendingPathComponent(".claude.json") : cli.appendingPathComponent(".claude.json")
      return [pair(own, "skills", ".claude.json", true), (cli.appendingPathComponent("skills"), file, false)]
    case .agy:
      return [own, source ?? user].enumerated().flatMap { i, base in
        ["antigravity", "config", "antigravity-cli"].map { path in
          pair(base.appendingPathComponent(".gemini/" + path), "skills", "mcp_config.json", i == 0)
        }
      }
    case .go:
      let local = pair(config, "opencode/skills", "opencode/opencode.json", account.link?.sharesOpenCode == true)
      if local.2 { return [local] }
      return [pair(own, "config/opencode/skills", "config/opencode/opencode.json", true), local]
    }
  }

  var mcpFiles: [(URL, Bool)] {
    var files = [(commonMCP, false)]
    for (_, file, native) in roots {
      files.append((file, native))
      if account?.provider == .go {
        files.append((file.deletingPathExtension().appendingPathExtension("jsonc"), native))
      }
    }
    return files
  }

  func skills() -> [SharedSkill] {
    var files = Set<String>()
    var names: Set<String> = ["goal", "plan", "context", "compact", "queue", "steer"]
    var result: [SharedSkill] = []
    for (index, folder) in ([shared] + roots.map { $0.0 }).enumerated() {
      for var skill in SharedSkill.discover(in: folder) where files.insert(skill.file.path).inserted {
        if index > 0 { skill.provider = account?.provider }
        if !names.insert(skill.name).inserted {
          skill.alias = (index == 0 ? "shared" : account?.provider.command ?? "local") + ":" + skill.name
          if !names.insert(skill.command).inserted { continue }
        }
        result.append(skill)
      }
    }
    return result
  }
}

extension Store {
  func resources(for account: Account?) -> AgentResources? {
    guard let shared = profiles?.skillDirectory else { return nil }
    let config = ProcessInfo.processInfo.environment["XDG_CONFIG_HOME"].flatMap {
      $0.hasPrefix("/") ? URL(fileURLWithPath: $0) : nil
    }
    return AgentResources(shared: shared, account: account, home: home, config: config)
  }

  func updateResources(_ change: (inout ResourcePreferences) -> Void) {
    var preferences = library.resources ?? ResourcePreferences()
    change(&preferences)
    _ = saveResources(preferences)
  }

  func saveResources(_ preferences: ResourcePreferences) -> Bool {
    if runtime != nil { return forward(.resources(preferences)) }
    var updated = library
    updated.resources = preferences
    return saveSettings(updated)
  }
}
