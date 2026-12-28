import Foundation
import Darwin

enum AgentEvent {
    case steerReady((String, String) -> Void)
    case steerResponse(String, Bool)
    case text(String)
    case tool(String)
    case child(NativeChild)
    case session(String)
    case usage(UsageReading)
    case approval(String, [String], (Int?) -> Void)
}

struct AgentFailure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

typealias WireObject = [String: Any]

/// One active turn. Only the provider session ID outlives the subprocess.
final class AgentRun: @unchecked Sendable {
    private let state = NSLock()
    private var activeProcess: Process?
    private var activeConnection: AgentWire?
    private var cancellationRequested = false

    static func modes(_ provider: Provider) -> [String] {
        switch provider {
        case .codex: ["read-only", "workspace-write", "danger-full-access"]
        case .claude: ["manual", "acceptEdits", "auto", "plan", "bypassPermissions"]
        case .agy: ["ask", "accept-edits", "auto", "plan"]
        case .go: ["ask"]
        }
    }

    static func accountDirectory(_ account: Account, home: URL) -> URL {
        home.appendingPathComponent("accounts", isDirectory: true)
            .appendingPathComponent(account.provider.rawValue, isDirectory: true)
            .appendingPathComponent(account.name, isDirectory: true)
    }

    static func environment(_ account: Account, home: URL) -> [String: String] {
        let host = ProcessInfo.processInfo.environment
        let allowed = ["USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TERM", "SSH_AUTH_SOCK"]
        var environment = host.filter { allowed.contains($0.key) }
        let shellHome = FileManager.default.homeDirectoryForCurrentUser.path
        environment["PATH"] = Workspace.searchPath
        environment["HOME"] = shellHome
        let accountPath = accountDirectory(account, home: home).path
        switch account.provider {
        case .codex:
            environment["CODEX_HOME"] = accountPath
        case .claude:
            environment["USER"] = NSUserName()
            environment["CLAUDE_CONFIG_DIR"] = accountPath
        case .agy:
            environment["HOME"] = accountPath
            environment["AGY_CLI_DISABLE_AUTO_UPDATE"] = "true"
        case .go:
            environment["HOME"] = accountPath
            environment["XDG_DATA_HOME"] = accountPath + "/data"
            environment["XDG_CONFIG_HOME"] = accountPath + "/config"
            environment["XDG_STATE_HOME"] = accountPath + "/state"
            environment["XDG_CACHE_HOME"] = accountPath + "/cache"
            environment["OPENCODE_DISABLE_CLAUDE_CODE"] = "1"
            environment["OPENCODE_DISABLE_AUTOUPDATE"] = "1"
            environment["OPENCODE_DISABLE_PROJECT_CONFIG"] = "1"
        }
        return environment
    }

    func cancel() {
        state.lock()
        guard !cancellationRequested else { state.unlock(); return }
        cancellationRequested = true
        let process = activeProcess
        let connection = activeConnection
        state.unlock()
        guard let process else { return }
        // Leave time for the provider to stop its active tools before terminating.
        DispatchQueue.global().asyncAfter(deadline: .now() + 2) { Self.stop(process) }
        DispatchQueue.global().async {
            if connection?.requestCancellation() != true { Self.stop(process) }
        }
    }

    func run(account: Account, home: URL, cwd: URL, choice: Choice, session: String?, prompt: String, executable: URL? = nil,
             images: [URL] = [], servers: [MCPServer] = [],
             event: @escaping (AgentEvent) -> Void) throws {
        guard account.name.range(of: #"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"#, options: .regularExpression) != nil,
              choice.accountID == account.id else {
            throw AgentFailure(message: "アカウントの指定を確認してください。")
        }
        if !choice.mode.isEmpty && !Self.modes(account.provider).contains(choice.mode) {
            throw AgentFailure(message: "このエージェントでは指定した権限モードを使えません。")
        }
        let promptImages = try images.map(PromptImage.init)
        let directory = Self.accountDirectory(account, home: home)
        let accounts = home.appendingPathComponent("accounts", isDirectory: true).resolvingSymlinksInPath()
        let expectedDirectory = accounts.appendingPathComponent(account.provider.rawValue, isDirectory: true)
            .appendingPathComponent(account.name, isDirectory: true)
        guard directory.resolvingSymlinksInPath().standardizedFileURL == expectedDirectory.standardizedFileURL else {
            throw AgentFailure(message: "指定されたアカウントの保存先が別の場所を指しています。")
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        let command = account.provider.command
        guard let executable = executable ?? Workspace.executable(account.provider) else {
            throw AgentFailure(message: "\(command) が見つかりません。CLI をインストールしてください。")
        }
        var environment = Self.environment(account, home: home)
        if account.provider != .codex {
            try account.link?.configure(account.provider, executable: executable, environment: &environment)
        }

        var arguments: [String]
        switch account.provider {
        case .codex:
            arguments = CodexAuthentication.arguments(linked: account.link != nil)
        case .claude:
            arguments = ["-p", "--input-format", "stream-json", "--output-format", "stream-json",
                         "--verbose", "--include-partial-messages", "--permission-prompts", "host"]
            if account.link != nil { arguments += ["--setting-sources", "user"] }
            if choice.mode.isEmpty { arguments += ["--permission-mode", "manual"] }
            else if choice.mode == "bypassPermissions" { arguments += ["--dangerously-skip-permissions"] }
            else { arguments += ["--permission-mode", choice.mode] }
            if !choice.model.isEmpty { arguments += ["--model", choice.model] }
            if let session { arguments += ["--resume", session] }
            if !servers.isEmpty {
                let definitions = Dictionary(uniqueKeysWithValues: servers.map { ($0.name, $0.definition) })
                arguments += ["--mcp-config", try wireString(["mcpServers": definitions])]
            }
        case .agy:
            arguments = ["acp"]
            if account.link != nil {
                arguments += ["--gemini-dir", directory.appendingPathComponent(".gemini").path,
                              "--app-data-dir", "antigravity-cli"]
            } else {
                try Workspace.requireAgyKeychain(home: directory)
            }
        case .go:
            let model = try GoModel.resolve(choice.model)
            var config: WireObject = [
                "model": model, "update": "disable",
                "policies": [
                    ["action": "provider.use", "resource": "*", "effect": "deny"],
                    ["action": "provider.use", "resource": "opencode-go", "effect": "allow"]
                ]
            ]
            if choice.mode == "ask" {
                config["permissions"] = [["action": "*", "resource": "*", "effect": "ask"]]
            }
            environment["OPENCODE_CONFIG_CONTENT"] = try wireString(config)
            arguments = ["acp"]
        }
        let process = Process()
        process.environment = environment
        process.executableURL = executable
        process.arguments = arguments
        process.currentDirectoryURL = cwd
        let connection = AgentWire(process: process)

        do { try launch(process, connection: connection) }
        catch { connection.close(); throw error }
        defer {
            connection.close()
            Self.stop(process)
            process.waitUntilExit()
            state.lock()
            activeProcess = nil
            activeConnection = nil
            state.unlock()
        }

        do {
            switch account.provider {
            case .codex:
                let authentication = account.link.map { CodexAuthentication(source: $0.codexTokens) }
                try CodexTurn(wire: connection, authentication: authentication, emit: event)
                    .run(cwd: cwd, choice: choice, session: session, prompt: prompt, images: promptImages, servers: servers)
            case .claude:
                try ClaudeTurn(wire: connection, emit: event).run(prompt: prompt, images: promptImages)
            case .agy, .go:
                try ACPTurn(wire: connection, emit: event, provider: account.provider)
                    .run(cwd: cwd, choice: choice, session: session, prompt: prompt, images: promptImages, link: account.link, servers: servers)
            }
        } catch {
            if state.withLock({ cancellationRequested }) { throw CancellationError() }
            if account.provider == .codex, account.link != nil, !(error is CodexAuthentication.Failure) {
                throw AgentFailure(message: "連携アカウントで Codex の実行を完了できませんでした。")
            }
            throw error
        }
        if state.withLock({ cancellationRequested }) { throw CancellationError() }
    }

    private func launch(_ process: Process, connection: AgentWire) throws {
        state.lock()
        defer { state.unlock() }
        guard !cancellationRequested else { throw CancellationError() }
        guard activeProcess == nil else { throw AgentFailure(message: "エージェントはすでに実行中です。") }
        try process.run()
        activeProcess = process
        activeConnection = connection
    }

    private static func stop(_ process: Process) {
        guard process.isRunning else { return }
        process.terminate()
        let pid = process.processIdentifier
        DispatchQueue.global().asyncAfter(deadline: .now() + 2) {
            if process.isRunning { kill(pid, SIGKILL) }
        }
    }
}
