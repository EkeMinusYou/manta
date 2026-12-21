import Darwin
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
        if job.project.isTaskFolder { return try taskFolder(job: job, home: home, create: true) }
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
        if job.project.isTaskFolder { return try taskFolder(job: job, home: home, create: false) }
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

    private static func taskFolder(job: Job, home: URL, create: Bool) throws -> URL {
        guard let id = UUID(uuidString: job.id), id.uuidString == job.id.uppercased() else {
            throw WorkspaceError("ワーカーの ID が無効です。")
        }
        let profile = home.standardizedFileURL
        let root = canonical(profile.deletingLastPathComponent())
            .appendingPathComponent(profile.lastPathComponent, isDirectory: true)
        let tasks = root.appendingPathComponent("tasks", isDirectory: true)
        let folder = tasks.appendingPathComponent(id.uuidString, isDirectory: true)
        let invalid = WorkspaceError("このワーカーの専用フォルダを確認できません。")
        guard create ? job.path == nil : job.path == folder.path else { throw invalid }

        let directoryFlags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
        if create && !FileManager.default.fileExists(atPath: root.path) {
            try FileManager.default.createDirectory(
                at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        }
        let profileFD = open(root.path, directoryFlags)
        guard profileFD >= 0 else { throw invalid }
        defer { close(profileFD) }

        if create, mkdirat(profileFD, "tasks", 0o700) != 0, errno != EEXIST { throw invalid }
        let tasksFD = openat(profileFD, "tasks", directoryFlags)
        guard tasksFD >= 0 else { throw invalid }
        defer { close(tasksFD) }
        guard isPrivateTaskDirectory(tasksFD) else { throw invalid }

        if create, mkdirat(tasksFD, id.uuidString, 0o700) != 0 {
            if errno == EEXIST { throw WorkspaceError("このワーカーの専用フォルダはすでに存在します。") }
            throw invalid
        }
        let folderFD = openat(tasksFD, id.uuidString, directoryFlags)
        guard folderFD >= 0 else { throw invalid }
        defer { close(folderFD) }
        guard isPrivateTaskDirectory(folderFD), canonical(folder).path == folder.path else { throw invalid }
        return folder
    }

    private static func isPrivateTaskDirectory(_ fd: Int32) -> Bool {
        var info = stat()
        return fstat(fd, &info) == 0 && info.st_uid == getuid() && info.st_mode & 0o077 == 0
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

    private static func verifiedCheckout(
        job: Job, project: URL, repository: URL, checkout: URL,
        environment: [String: String]? = nil, fields: [String]? = nil
    ) throws -> URL {
        let actualCheckout = try existingDirectory(checkout)
        let registration = try fields ?? registeredCheckout(
            job: job, repository: repository, checkout: actualCheckout, environment: environment)
        guard !registration.isEmpty, try repositoryRoot(actualCheckout, environment: environment)?.path == actualCheckout.path else {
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

    private static func registeredCheckout(
        job: Job, repository: URL, checkout: URL, environment: [String: String]? = nil
    ) throws -> [String] {
        let expectedBranch = "branch refs/heads/" + branch(job)
        let worktrees = try git(["worktree", "list", "--porcelain", "-z"], at: repository, environment: environment)
        let matches = worktrees.components(separatedBy: "\0\0")
            .map { $0.components(separatedBy: "\0") }
            .filter { $0.contains(expectedBranch) }
        guard matches.count == 1, let fields = matches.first, let path = fields.first,
              path.hasPrefix("worktree "),
              canonical(URL(fileURLWithPath: String(path.dropFirst("worktree ".count)))).path == checkout.path,
              !fields.contains(where: { $0.hasPrefix("prunable") }) else { return [] }
        return fields
    }

    private static func branch(_ job: Job) -> String {
        "manta/" + job.id.lowercased()
    }

    private static func projectFolder(_ project: Project) throws -> URL {
        guard project.path.hasPrefix("/") else {
            throw WorkspaceError("プロジェクトに絶対パスを指定してください。")
        }
        let folder = try existingDirectory(URL(fileURLWithPath: project.path, isDirectory: true))
        guard folder.path == project.path else {
            throw WorkspaceError("登録した作業先の場所が変わっています。Bot の設定でフォルダを選び直してください。")
        }
        return folder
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

    private static func repositoryRoot(_ folder: URL, environment: [String: String]? = nil) throws -> URL? {
        let result = try run(gitBinary, ["rev-parse", "--show-toplevel"], at: folder, environment: environment)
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

    private static func git(_ arguments: [String], at folder: URL, environment: [String: String]? = nil) throws -> String {
        let result = try run(gitBinary, arguments, at: folder, environment: environment)
        guard result.status == 0 else { throw WorkspaceError(result.output) }
        return result.output
    }

    private static var localGitEnvironment: [String: String] {
        [
            "HOME": FileManager.default.homeDirectoryForCurrentUser.path,
            "PATH": searchPath,
            "LC_ALL": "C",
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_CONFIG_COUNT": "1",
            "GIT_CONFIG_KEY_0": "core.hooksPath",
            "GIT_CONFIG_VALUE_0": "/dev/null"
        ]
    }

    private static func run(
        _ binary: URL, _ arguments: [String], at folder: URL,
        environment: [String: String]? = nil
    ) throws -> (status: Int32, output: String) {
        let command = Process()
        command.executableURL = binary
        command.arguments = arguments
        command.currentDirectoryURL = folder
        command.environment = environment ?? localGitEnvironment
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

enum WorktreeCleanupOutcome: Equatable {
    case notWorktree
    case eligible
    case kept(String)
    case removed
}

extension Workspace {
    private static var cleanupGitEnvironment: [String: String] {
        var environment = localGitEnvironment
        environment["GIT_CONFIG_GLOBAL"] = "/dev/null"
        environment["GIT_CONFIG_NOSYSTEM"] = "1"
        environment["GIT_ATTR_NOSYSTEM"] = "1"
        environment["GIT_ALLOW_PROTOCOL"] = ""
        environment["GIT_NO_LAZY_FETCH"] = "1"
        environment["GIT_NO_REPLACE_OBJECTS"] = "1"
        environment["GIT_OPTIONAL_LOCKS"] = "0"
        let settings = [
            ("core.fsmonitor", "false"),
            ("core.untrackedCache", "false"),
            ("core.ignoreStat", "false"),
            ("core.trustctime", "true"),
            ("core.checkStat", "default"),
            ("core.fileMode", "true")
        ]
        environment["GIT_CONFIG_COUNT"] = String(settings.count + 1)
        for (index, (key, value)) in settings.enumerated() {
            environment["GIT_CONFIG_KEY_\(index + 1)"] = key
            environment["GIT_CONFIG_VALUE_\(index + 1)"] = value
        }
        return environment
    }

    static func cleanup(job: Job, home: URL, remove: Bool) -> WorktreeCleanupOutcome {
        guard !job.project.isTaskFolder else { return .notWorktree }
        guard !job.active, job.queued.isEmpty else { return .kept("実行中または追加指示を保留中です。") }
        guard let path = job.path else { return .notWorktree }
        guard path.hasPrefix("/") else { return .kept("作業場所を確認できません。") }
        let environment = cleanupGitEnvironment
        do {
            let project = try projectFolder(job.project)
            guard let repository = try repositoryRoot(project, environment: environment) else {
                return path == project.path ? .notWorktree : .kept("元のリポジトリを確認できません。")
            }
            let checkout = try checkoutPath(job: job, home: home)
            let registration = try registeredCheckout(
                job: job, repository: repository, checkout: checkout, environment: environment)
            guard !registration.isEmpty, repository.path != checkout.path else {
                return .kept("Manta が作成した worktree を確認できません。")
            }
            guard !registration.contains(where: { $0.hasPrefix("locked") }) else {
                return .kept("worktree はロックされています。")
            }
            let expected = try verifiedCheckout(
                job: job, project: project, repository: repository, checkout: checkout,
                environment: environment, fields: registration)
            let commonDirectory = try git(
                ["rev-parse", "--path-format=absolute", "--git-common-dir"], at: repository, environment: environment)
            let checkoutCommonDirectory = try git(
                ["rev-parse", "--path-format=absolute", "--git-common-dir"], at: checkout, environment: environment)
            let adminPath = try git(["rev-parse", "--absolute-git-dir"], at: checkout, environment: environment)
            let admin = canonical(URL(fileURLWithPath: adminPath, isDirectory: true))
            let linkedCheckouts = canonical(URL(fileURLWithPath: commonDirectory).appendingPathComponent("worktrees"))
            let backlink = try String(contentsOf: admin.appendingPathComponent("gitdir"), encoding: .utf8)
                .trimmingCharacters(in: .newlines)
            guard path == expected.path,
                  canonical(URL(fileURLWithPath: commonDirectory)).path
                    == canonical(URL(fileURLWithPath: checkoutCommonDirectory)).path,
                  admin.deletingLastPathComponent().path == linkedCheckouts.path,
                  canonical(URL(fileURLWithPath: backlink, relativeTo: admin)).path == checkout.appendingPathComponent(".git").path,
                  try git(["symbolic-ref", "HEAD"], at: checkout, environment: environment) == "refs/heads/" + branch(job)
            else {
                return .kept("作業場所が記録と一致しません。")
            }
            if let reason = try cleanupHold(at: checkout, admin: admin, environment: environment) {
                return .kept(reason)
            }
            let baseline = try git(["rev-parse", "--verify", "HEAD^{commit}"], at: repository, environment: environment)
            let head = try git(["rev-parse", "--verify", "HEAD^{commit}"], at: checkout, environment: environment)
            let ref = "refs/heads/" + branch(job)
            let reflog = try git(["reflog", "show", "--format=%H", "HEAD", ref, "--"], at: checkout, environment: environment)
            let commits = Set(reflog.split(separator: "\n").map(String.init))
            guard !commits.isEmpty, ([baseline, head] + commits).allSatisfy(isGitObjectID) else {
                return .kept("コミット履歴を確認できません。")
            }
            let missing = try git(
                ["rev-list", "--max-count=1", head] + commits.sorted() + ["^" + baseline, "--"],
                at: checkout, environment: environment)
            guard missing.isEmpty else { return .kept("元のリポジトリにないコミットがあります。") }
            guard remove else { return .eligible }
            // Git's removal check omits ignored files.
            if let reason = try cleanupHold(at: checkout, admin: admin, environment: environment) { return .kept(reason) }
            _ = try git(["worktree", "remove", "--", checkout.path], at: repository, environment: environment)
            dropMergedWorkerBranch(ref, job: job, head: head, at: repository, environment: environment)
            return .removed
        } catch {
            return .kept("Git の状態を確認できないため保持しました。")
        }
    }

    private static func cleanupHold(at checkout: URL, admin: URL, environment: [String: String]) throws -> String? {
        let metadata = try FileManager.default.contentsOfDirectory(atPath: admin.path)
        let operations: Set<String> = [
            "index.lock", "locked", "MERGE_HEAD", "MERGE_AUTOSTASH", "CHERRY_PICK_HEAD", "REVERT_HEAD",
            "REBASE_HEAD", "rebase-apply", "rebase-merge", "sequencer", "BISECT_START", "BISECT_LOG"
        ]
        if !operations.isDisjoint(with: metadata) { return "Git の操作中です。" }
        let filters = try run(gitBinary, ["config", "--name-only", "--get-regexp", #"^filter\."#],
                              at: checkout, environment: environment)
        if filters.status != 1 || !filters.output.isEmpty { return "外部 Git フィルタが設定されています。" }

        let index = try git(["ls-files", "-v", "--stage", "-z"], at: checkout, environment: environment)
        for entry in index.split(separator: "\0") {
            guard entry.hasPrefix("H ") else { return "Git が一部のファイルの状態を追跡していません。" }
            if entry.hasPrefix("H 160000 ") { return "サブモジュールがあります。" }
        }
        let status = try git(
            ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching", "--ignore-submodules=none"],
            at: checkout, environment: environment)
        return status.isEmpty ? nil : "未コミットの変更、未追跡ファイル、または無視されたファイルがあります。"
    }

    private static func isGitObjectID(_ value: String) -> Bool {
        (value.utf8.count == 40 || value.utf8.count == 64)
            && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    private static func dropMergedWorkerBranch(
        _ ref: String, job: Job, head: String, at repository: URL, environment: [String: String]
    ) {
        guard (try? git(["rev-parse", "--verify", ref], at: repository, environment: environment)) == head,
              (try? git(["for-each-ref", "--format=%(upstream)", ref], at: repository, environment: environment)) == ""
        else { return }
        _ = try? git(["branch", "--delete", "--", branch(job)], at: repository, environment: environment)
    }
}

struct WorkspaceError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
