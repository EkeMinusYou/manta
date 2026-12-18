import Foundation
import AppKit

enum Workspace {
    static var searchPath: String {
        let inherited = ProcessInfo.processInfo.environment["PATH"] ?? ""
        let local = FileManager.default.homeDirectoryForCurrentUser
        let extra = [
            "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin",
            local.appendingPathComponent(".local/bin").path,
            local.appendingPathComponent(".bun/bin").path
        ]
        var seen = Set<String>()
        return (inherited.components(separatedBy: ":") + extra)
            .filter { $0.hasPrefix("/") && seen.insert($0).inserted }
            .joined(separator: ":")
    }

    static func executable(_ provider: Provider) -> URL? {
        executable(named: provider.command)
    }

    static func prepare(job: Job, home: URL) throws -> URL {
        let project = try projectFolder(job.project)
        guard let repository = try repositoryRoot(project) else { return project }

        let checkout = try checkoutPath(job: job, home: home)
        guard !FileManager.default.fileExists(atPath: checkout.path),
              (try? FileManager.default.destinationOfSymbolicLink(atPath: checkout.path)) == nil else {
            throw WorkspaceError("このワーカー用の worktree はすでに存在します。")
        }
        guard let worktrunk = executable(named: "wt") else {
            throw WorkspaceError("Git のワーカーを始めるには Worktrunk（wt）が必要です。")
        }

        try FileManager.default.createDirectory(at: checkout.deletingLastPathComponent(), withIntermediateDirectories: true)
        let result = try run(worktrunk, [
            "switch", "--create", "--base=@", "--no-hooks", "--no-cd",
            "--path", checkout.path, branch(job)
        ], at: repository)
        guard result.status == 0 else {
            throw WorkspaceError("worktree を作成できませんでした。\n\(result.output)")
        }
        return try verifiedCheckout(job: job, project: project, repository: repository, checkout: checkout)
    }

    static func validate(job: Job, home: URL) throws -> URL {
        guard let savedPath = job.path, savedPath.hasPrefix("/") else {
            throw WorkspaceError("このワーカーの作業場所が記録されていません。")
        }
        let project = try projectFolder(job.project)
        let current: URL
        if let repository = try repositoryRoot(project) {
            current = try verifiedCheckout(
                job: job, project: project, repository: repository, checkout: checkoutPath(job: job, home: home)
            )
        } else {
            current = project
        }
        guard canonical(URL(fileURLWithPath: savedPath)).path == current.path else {
            throw WorkspaceError("このワーカーの作業場所が変更されています。")
        }
        return current
    }

    static func login(account: Account, home: URL) throws {
        guard let binary = executable(account.provider) else {
            throw WorkspaceError("\(account.provider.title) の CLI が見つかりません。")
        }
        let folder = try accountFolder(account, home: home)
        try FileManager.default.createDirectory(
            at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700]
        )

        if account.provider == .agy { try AgyKeychain.prepare(home:folder, create:true) }
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("Manta-Login-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(
            at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700]
        )
        let script = directory.appendingPathComponent("Manta Login.command")
        do {
            let body = loginScript(account: account, home: home, folder: folder, binary: binary)
            try body.write(to: script, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: script.path)

            guard NSWorkspace.shared.open(script) else {
                throw WorkspaceError("ログイン用のターミナルを開けませんでした。")
            }
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw error
        }
    }

    static func requireAgyKeychain(home: URL) throws {
        try AgyKeychain.prepare(home:home, create:false)
    }

    static func loginScript(account: Account, home: URL, folder: URL, binary: URL) -> String {
        let arguments: [String]
        switch account.provider {
        case .claude: arguments = ["auth", "login", "--claudeai"]
        case .codex: arguments = ["-c", "cli_auth_credentials_store=\"file\"", "login"]
        case .agy: arguments = ["acp", "--login"]
        case .go: arguments = ["auth", "login", "--standalone"]
        }
        let keys = Set([
            "HOME", "PATH", "LANG", "LC_ALL", "LC_CTYPE", "USER", "LOGNAME", "TMPDIR",
            "CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_CLI_DISABLE_AUTO_UPDATE",
            "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME",
            "OPENCODE_DISABLE_CLAUDE_CODE", "OPENCODE_DISABLE_AUTOUPDATE", "OPENCODE_DISABLE_PROJECT_CONFIG"
        ])
        let environment = AgentRun.environment(account, home: home)
            .filter { keys.contains($0.key) }
            .sorted { $0.key < $1.key }
            .map { "\($0.key)=\($0.value)" }
        let variables = environment.map(quote).joined(separator: " ")
        let command = ([binary.path] + arguments).map(quote).joined(separator: " ")
        return """
        #!/bin/sh
        trap '/bin/rm -f -- "$0"; /bin/rmdir -- "$(/usr/bin/dirname "$0")"' EXIT
        cd -- \(quote(folder.path)) || exit 1
        run_account() { /usr/bin/env -i "TERM=${TERM:-xterm-256color}" \(variables) "$@"; }
        run_account \(command)
        status=$?
        if [ "$status" -ne 0 ]; then
            printf '\\nログインに失敗しました（終了コード %s）。Return キーで閉じます。' "$status"
            read -r ignored
        fi
        exit "$status"

        """
    }

    private static func quote(_ text: String) -> String {
        "'" + text.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }

    private static func executable(named name: String) -> URL? {
        for directory in searchPath.components(separatedBy: ":") {
            let url = URL(fileURLWithPath: directory, isDirectory: true).appendingPathComponent(name)
            if FileManager.default.isExecutableFile(atPath: url.path),
               (try? url.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == false {
                return url
            }
        }
        return nil
    }

    private static func accountFolder(_ account: Account, home: URL) throws -> URL {
        guard account.name.range(of: #"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"#, options: .regularExpression) != nil else {
            throw WorkspaceError("アカウント名が無効です。")
        }
        let accounts = canonical(home).appendingPathComponent("accounts", isDirectory: true)
        let folder = accounts.appendingPathComponent(account.provider.rawValue, isDirectory: true)
            .appendingPathComponent(account.name, isDirectory: true)
        guard canonical(folder).path == folder.path else {
            throw WorkspaceError("アカウントの保存場所が変更されています。")
        }
        return folder
    }

    private static func checkoutPath(job: Job, home: URL) throws -> URL {
        guard UUID(uuidString: job.id) != nil else {
            throw WorkspaceError("ワーカーの ID が無効です。")
        }
        let folder = canonical(home).appendingPathComponent("worktrees", isDirectory: true)
            .appendingPathComponent(job.id, isDirectory: true)
        guard canonical(folder).path == folder.path else {
            throw WorkspaceError("worktree の保存場所が変更されています。")
        }
        return folder
    }

    private static func verifiedCheckout(job: Job, project: URL, repository: URL, checkout: URL) throws -> URL {
        let actualCheckout = try existingDirectory(checkout)
        let expectedBranch = "refs/heads/" + branch(job)
        let worktrees = try git(["worktree", "list", "--porcelain", "-z"], at: repository)
        let registered = worktrees.components(separatedBy: "\0\0").contains { entry in
            let fields = entry.components(separatedBy: "\0")
            guard let path = fields.first, path.hasPrefix("worktree ") else { return false }
            return canonical(URL(fileURLWithPath: String(path.dropFirst("worktree ".count)))).path == actualCheckout.path
                && fields.contains("branch " + expectedBranch)
                && !fields.contains(where: { $0.hasPrefix("prunable") })
        }
        guard registered, try repositoryRoot(actualCheckout)?.path == actualCheckout.path else {
            throw WorkspaceError("登録済みのリポジトリにこのワーカーの worktree が見つかりません。")
        }
        let relative = project.pathComponents.dropFirst(repository.pathComponents.count)
        let requested = relative.reduce(actualCheckout) { $0.appendingPathComponent($1, isDirectory: true) }
        let resolved = try existingDirectory(requested)
        guard resolved.path == requested.path else {
            throw WorkspaceError("worktree 内の作業場所が変更されています。")
        }
        return resolved
    }

    private static func branch(_ job: Job) -> String {
        "manta/" + job.id.lowercased()
    }

    private static func projectFolder(_ project: Project) throws -> URL {
        guard project.path.hasPrefix("/") else {
            throw WorkspaceError("プロジェクトに絶対パスを指定してください。")
        }
        return try existingDirectory(URL(fileURLWithPath: project.path, isDirectory: true))
    }

    private static func existingDirectory(_ url: URL) throws -> URL {
        let resolved = canonical(url)
        var directory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: resolved.path, isDirectory: &directory),
              directory.boolValue else {
            throw WorkspaceError("作業フォルダが見つかりません。\n\(resolved.path)")
        }
        return resolved
    }

    private static func canonical(_ url: URL) -> URL {
        url.standardizedFileURL.resolvingSymlinksInPath()
    }

    private static func repositoryRoot(_ folder: URL) throws -> URL? {
        let result = try run(gitBinary, ["rev-parse", "--show-toplevel"], at: folder)
        if result.status == 0 {
            return canonical(URL(fileURLWithPath: result.output, isDirectory: true))
        }
        if result.output.hasPrefix("fatal: not a git repository") {
            var parent = folder
            while true {
                let marker = parent.appendingPathComponent(".git")
                if FileManager.default.fileExists(atPath: marker.path)
                    || (try? FileManager.default.destinationOfSymbolicLink(atPath: marker.path)) != nil {
                    break
                }
                let next = parent.deletingLastPathComponent()
                if next.path == parent.path { return nil }
                parent = next
            }
        }
        throw WorkspaceError("Git の作業場所を確認できませんでした。\n\(result.output)")
    }

    private static var gitBinary: URL { URL(fileURLWithPath: "/usr/bin/git") }

    private static func git(_ arguments: [String], at folder: URL) throws -> String {
        let result = try run(gitBinary, arguments, at: folder)
        guard result.status == 0 else { throw WorkspaceError(result.output) }
        return result.output
    }

    private static func run(
        _ binary: URL, _ arguments: [String], at folder: URL,
        environment: [String: String]? = nil
    ) throws -> (status: Int32, output: String) {
        let command = Process()
        command.executableURL = binary
        command.arguments = arguments
        command.currentDirectoryURL = folder
        command.environment = environment ?? [
            "HOME": FileManager.default.homeDirectoryForCurrentUser.path,
            "PATH": searchPath,
            "LC_ALL": "C",
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_CONFIG_COUNT": "1",
            "GIT_CONFIG_KEY_0": "core.hooksPath",
            "GIT_CONFIG_VALUE_0": "/dev/null"
        ]
        command.standardInput = FileHandle.nullDevice
        let output = Pipe()
        command.standardOutput = output
        command.standardError = output
        try command.run()
        let data = output.fileHandleForReading.readDataToEndOfFile()
        command.waitUntilExit()
        return (command.terminationStatus, String(decoding: data, as: UTF8.self)
            .trimmingCharacters(in: .newlines))
    }
}

struct WorkspaceError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
