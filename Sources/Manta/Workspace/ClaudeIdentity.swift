import Foundation

enum ClaudeIdentity {
    private struct Status: Decodable {
        let loggedIn: Bool
        let authMethod: String
        let apiProvider: String
        let configDirectory: String
        let email: String?
        let orgId: String?

        var subject: String? {
            guard let email, email.contains("@"),
                  email.rangeOfCharacter(from: CharacterSet.whitespacesAndNewlines.union(.controlCharacters)) == nil,
                  let orgId, let organization = UUID(uuidString: orgId) else { return nil }
            return "\(organization.uuidString.lowercased())/\(email.lowercased())"
        }
    }

    static func discover(directory: URL, executable: URL) throws -> (subject: String, label: String) {
        let home = FileManager.default.homeDirectoryForCurrentUser
        let environment = ["HOME": home.path, "PATH": Workspace.searchPath]
        return try sourceIdentity(directory: directory, executable: executable, environment: environment)
    }

    static func configure(directory: URL, executable: URL, subject: String,
                          environment: inout [String: String]) throws {
        guard let path = environment["CLAUDE_CONFIG_DIR"], path.hasPrefix("/") else {
            throw WorkspaceError("Claude Code の専用設定先を確認できませんでした。")
        }
        let destination = URL(fileURLWithPath: path, isDirectory: true)
        guard canonicalPath(destination) != canonicalPath(directory) else {
            throw WorkspaceError("Claude Code の認証元と専用設定先が同じです。")
        }

        let source = try sourceIdentity(directory: directory, executable: executable, environment: environment)
        guard source.subject == subject else {
            throw WorkspaceError("Claude Code の認証元で現在使われているアカウントが、登録時と異なります。")
        }

        var isolated = environment
        // An empty override selects Claude Code's default credential store.
        isolated["CLAUDE_SECURESTORAGE_CONFIG_DIR"] = credentialDirectory(directory, environment: environment)
        isolated["ANTHROPIC_CONFIG_DIR"] = destination.appendingPathComponent("anthropic").path
        let failure = WorkspaceError("Claude Code の認証を専用設定先で確認できませんでした。")
        guard let effective = status(directory: destination, executable: executable, environment: isolated, exitCode: 0),
              effective.loggedIn, effective.authMethod == "claude.ai" else { throw failure }

        if effective.email == nil && effective.orgId == nil {
            // The account metadata can be absent in a fresh config directory. Show that
            // the status changes when only the credential store selection changes.
            var unlinked = isolated
            unlinked["CLAUDE_SECURESTORAGE_CONFIG_DIR"] = destination.appendingPathComponent(".auth-check-\(UUID())").path
            guard let empty = status(directory: destination, executable: executable, environment: unlinked, exitCode: 1),
                  !empty.loggedIn, empty.authMethod == "none" else { throw failure }
        } else if effective.subject != subject {
            throw WorkspaceError("Claude Code の専用設定先で別のアカウントが検出されました。")
        }
        environment = isolated
    }

    private static func sourceIdentity(directory: URL, executable: URL,
                                       environment: [String: String]) throws -> (subject: String, label: String) {
        var source = environment
        source["CLAUDE_SECURESTORAGE_CONFIG_DIR"] = nil
        let path = credentialDirectory(directory, environment: environment)
        source["CLAUDE_CONFIG_DIR"] = path.isEmpty ? nil : path
        guard let active = status(directory: directory, executable: executable, environment: source, exitCode: 0),
              active.loggedIn, active.authMethod == "claude.ai", let subject = active.subject, let email = active.email else {
            throw WorkspaceError("Claude Code の認証元でログイン済みのアカウントを確認できませんでした。")
        }
        return (subject, email)
    }

    private static func credentialDirectory(_ directory: URL, environment: [String: String]) -> String {
        let home = environment["HOME"].map { URL(fileURLWithPath: $0, isDirectory: true) }
            ?? FileManager.default.homeDirectoryForCurrentUser
        let defaultDirectory = home.appendingPathComponent(".claude", isDirectory: true)
        return directory.path == defaultDirectory.path ? "" : directory.path
    }

    private static func canonicalPath(_ directory: URL) -> String {
        directory.resolvingSymlinksInPath().standardizedFileURL.path
    }

    private static func status(directory: URL, executable: URL, environment: [String: String], exitCode: Int32) -> Status? {
        guard let (data, code) = runStatus(executable: executable, environment: environment), code == exitCode,
              let status = try? JSONDecoder().decode(Status.self, from: data), status.apiProvider == "firstParty",
              status.configDirectory.hasPrefix("/"),
              canonicalPath(URL(fileURLWithPath: status.configDirectory)) == canonicalPath(directory) else { return nil }
        return status
    }

    private static func runStatus(executable: URL, environment: [String: String]) -> (Data, Int32)? {
        let process = Process()
        process.executableURL = executable
        process.arguments = ["auth", "status", "--json"]
        process.currentDirectoryURL = URL(fileURLWithPath: "/", isDirectory: true)
        process.environment = environment
        return try? IdentityProbe.read(process)
    }
}
