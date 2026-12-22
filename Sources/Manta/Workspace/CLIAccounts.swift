import Foundation

struct CLIAccounts {
  var links: [CLILink] = []
  var unavailable: [String] = []

  static func openCodeConsole() -> CLILink? {
    let paths = directories(.go, home: FileManager.default.homeDirectoryForCurrentUser,
                            environment: ProcessInfo.processInfo.environment)
    guard let directory = paths.first, let login = GoIdentity.consoleIdentity(directory: directory) else { return nil }
    return CLILink(provider: .go, directory: directory, subject: login.subject, label: login.label)
  }

  static func detect() async -> Self {
    scan()
  }

  static func scan(home: URL = FileManager.default.homeDirectoryForCurrentUser,
                   environment: [String: String] = ProcessInfo.processInfo.environment,
                   executable: (Provider) -> URL? = Workspace.executable) -> Self {
    var result = Self()
    for provider in Provider.allCases {
      if Task.isCancelled { break }
      guard let binary = executable(provider) else {
        result.unavailable.append(provider.title + " の CLI が見つかりません。")
        continue
      }
      let sources = directories(provider, home: home, environment: environment)
      for directory in sources {
        if Task.isCancelled { break }
        guard let identity = try? CLILink.discover(provider, directory: directory, executable: binary),
          !result.links.contains(where: { $0.provider == provider && $0.subject == identity.subject })
        else { continue }
        result.links.append(identity)
      }
      if !result.links.contains(where: { $0.provider == provider }) {
        switch provider {
        case .codex: result.unavailable.append("Codex で有効な ChatGPT ログインを確認できません。")
        case .claude: result.unavailable.append("Claude Code でメールアドレスと組織を確認できません。")
        case .agy: result.unavailable.append("Antigravity でログイン中のメールアドレスを確認できません。")
        case .go: result.unavailable.append("OpenCode Console のログインまたは Go 用 API キーを確認してください。")
        }
      }
    }
    return result
  }

  static func directories(_ provider: Provider, home: URL, environment: [String: String]) -> [URL] {
    let fm = FileManager.default
    func location(_ name: String) -> URL? {
      guard let path = environment[name], path.hasPrefix("/") else { return nil }
      return URL(fileURLWithPath: path, isDirectory: true)
    }
    let paths: [URL]
    switch provider {
    case .codex, .claude:
      let key = provider == .codex ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"
      let config = location("XDG_CONFIG_HOME") ?? home.appendingPathComponent(".config")
      let prefix = provider.command
      let siblings = ((try? fm.contentsOfDirectory(atPath: config.path)) ?? []).filter {
        $0 == prefix || $0.hasPrefix(prefix + "-") || $0.hasPrefix(prefix + ".") || $0.hasPrefix(prefix + "_")
      }.sorted()
      paths = [location(key), home.appendingPathComponent("." + prefix)].compactMap { $0 }
        + siblings.map { config.appendingPathComponent($0) }
    case .go:
      paths = [location("XDG_DATA_HOME") ?? home.appendingPathComponent(".local/share")]
    case .agy:
      paths = [home]
    }
    return paths.filter { directory in
      guard (try? directory.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true,
        !directory.resolvingSymlinksInPath().pathComponents.contains(".manta") else { return false }
      switch provider {
      case .codex: return fm.fileExists(atPath: directory.appendingPathComponent("auth.json").path)
      case .claude: return directory.lastPathComponent == ".claude" ||
        fm.fileExists(atPath: directory.appendingPathComponent(".claude.json").path)
      case .go: return fm.fileExists(atPath: directory.appendingPathComponent("opencode/opencode.db").path)
      case .agy: return fm.fileExists(atPath: directory.appendingPathComponent(".gemini").path)
      }
    }
  }
}
