import CryptoKit
import Foundation
import SQLite3

enum GoIdentity {
    private static let integrationID = "opencode-go"

    static func consoleIdentity(directory: URL) -> (subject: String, label: String)? {
        guard let file = try? database(in: directory) else { return nil }
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard let parent = realpath(file.deletingLastPathComponent().path, nil) else { return nil }
        defer { free(parent) }
        let path = URL(fileURLWithPath: String(cString: parent)).appendingPathComponent(file.lastPathComponent)
        guard sqlite3_open_v2(path.path, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOFOLLOW, nil) == SQLITE_OK else {
            return nil
        }
        let query = """
            SELECT integration_id, json_extract(value, '$.type'), json_extract(value, '$.metadata.server'),
                   json_extract(value, '$.metadata.accountID'), json_extract(value, '$.metadata.orgID'),
                   json_extract(value, '$.metadata.email'), json_extract(value, '$.metadata.orgName'),
                   length(json_extract(value, '$.access')) > 0 AND length(json_extract(value, '$.refresh')) > 0
            FROM credential WHERE integration_id IN ('opencode', 'opencode-go') AND active = 1
            """
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(db, query, -1, &statement, nil) == SQLITE_OK,
              sqlite3_step(statement) == SQLITE_ROW else { return nil }
        func field(_ index: Int32) -> String? {
            guard sqlite3_column_type(statement, index) == SQLITE_TEXT,
                  let bytes = sqlite3_column_text(statement, index) else { return nil }
            let value = String(cString: bytes)
            guard !value.isEmpty, value.utf8.count == sqlite3_column_bytes(statement, index),
                  value.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
            return value
        }
        guard field(0) == "opencode", field(1) == "oauth", field(2) == "https://opencode.ai/console",
              let account = field(3), let org = field(4), let email = field(5), email.contains("@"),
              sqlite3_column_int(statement, 7) == 1 else { return nil }
        let label = email + " · " + (field(6) ?? org)
        guard sqlite3_step(statement) == SQLITE_DONE else { return nil }
        let fingerprint = SHA256.hash(data: Data((account + "\n" + org).utf8)).hexString
        return ("console:" + fingerprint, label)
    }

    static func verifyConsole(directory: URL, subject: String) throws {
        guard consoleIdentity(directory: directory)?.subject == subject else {
            throw MantaError("OpenCode で登録時と同じアカウントと組織を選択してください。")
        }
    }

    static func discover(directory: URL, executable: URL) throws -> (subject: String, label: String) {
        if let login = consoleIdentity(directory: directory) { return login }
        let credential = try selectedKey(directory: directory, executable: executable)
        return (credential.subject, credential.label)
    }

    static func configure(
        directory: URL, executable: URL, subject: String, environment: inout [String: String]
    ) throws {
        if subject.hasPrefix("console:") {
            try verifyConsole(directory: directory, subject: subject)
            environment["HOME"] = FileManager.default.homeDirectoryForCurrentUser.path
            environment["XDG_DATA_HOME"] = directory.path
            environment["OPENCODE_DB"] = directory.appendingPathComponent("opencode/opencode.db").path
            for key in ["XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"] {
                environment[key] = ProcessInfo.processInfo.environment[key].flatMap { $0.hasPrefix("/") ? $0 : nil }
            }
            return
        }
        let credential = try selectedKey(directory: directory, executable: executable)
        guard credential.subject == subject else {
            throw WorkspaceError("OpenCode Go の選択中の認証が登録時から変わりました。")
        }
        guard environment["OPENCODE_DB"] == nil,
              let dataHome = environment["XDG_DATA_HOME"], dataHome.hasPrefix("/") else {
            throw WorkspaceError("OpenCode Go の専用データ保存先を確認できません。")
        }
        if let database = try database(in: URL(fileURLWithPath: dataHome, isDirectory: true)) {
            let listing = try run(
                ["auth", "list", "--format", "json", "--standalone"], database: database,
                executable: executable
            )
            guard let integrations = try? JSONDecoder().decode([Integration].self, from: listing),
                  integrations.allSatisfy({ $0.connections.allSatisfy { $0.type != "credential" } }) else {
                throw WorkspaceError("OpenCode Go の専用データ保存先に保存済みの認証があるか確認してください。")
            }
        }
        environment["OPENCODE_API_KEY"] = credential.key
    }

    private struct Integration: Decodable {
        struct Connection: Decodable {
            let type: String
        }

        let connections: [Connection]
    }

    private struct ExportedCredential: Decodable {
        struct Value: Decodable {
            let type: String
            let key: String?
        }

        let integrationID: String
        let label: String
        let active: Bool
        let value: Value
    }

    private static func selectedKey(directory: URL, executable: URL) throws -> (
        subject: String, label: String, key: String
    ) {
        let unavailable = WorkspaceError("OpenCode CLI で有効な OpenCode Go の API キーを確認してください。")
        guard let database = try database(in: directory) else { throw unavailable }
        let output = try run(
            ["auth", "export", integrationID, "--standalone"], database: database, executable: executable
        )
        guard let credentials = try? JSONDecoder().decode([ExportedCredential].self, from: output),
              credentials.allSatisfy({ $0.integrationID == integrationID }) else { throw unavailable }
        let active = credentials.filter(\.active)
        guard active.count == 1, let credential = active.first,
              credential.value.type == "key", let key = credential.value.key,
              !key.isEmpty, key.utf8.allSatisfy({ (33...126).contains($0) }) else { throw unavailable }
        let subject = SHA256.hash(data: Data(key.utf8)).hexString
        let exportedLabel = credential.label.trimmingCharacters(in: .whitespacesAndNewlines)
        let label = exportedLabel.isEmpty || exportedLabel.contains(key)
            || exportedLabel.rangeOfCharacter(from: .controlCharacters) != nil
            ? "OpenCode Go" : String(exportedLabel.prefix(120))
        return (subject, label, key)
    }

    private static func database(in directory: URL) throws -> URL? {
        let path = directory.appendingPathComponent("opencode/opencode.db")
        do {
            let attributes = try FileManager.default.attributesOfItem(atPath: path.path)
            guard attributes[.type] as? FileAttributeType == .typeRegular else {
                throw WorkspaceError("OpenCode CLI のデータベースの場所を確認してください。")
            }
            return path
        } catch let error as CocoaError where error.code == .fileNoSuchFile || error.code == .fileReadNoSuchFile {
            return nil
        } catch {
            throw WorkspaceError("OpenCode CLI のデータベースの場所を確認してください。")
        }
    }

    private static func run(_ arguments: [String], database: URL, executable: URL) throws -> Data {
        let failure = WorkspaceError("OpenCode CLI の認証情報を確認できませんでした。")
        let fm = FileManager.default
        let scratch = fm.temporaryDirectory.appendingPathComponent("manta-go-" + UUID().uuidString)
        do {
            try fm.createDirectory(at: scratch, withIntermediateDirectories: false,
                                   attributes: [.posixPermissions: 0o700])
        } catch { throw failure }
        defer { try? fm.removeItem(at: scratch) }

        let process = Process()
        process.executableURL = executable
        process.arguments = arguments
        process.currentDirectoryURL = scratch
        process.environment = [
            "HOME": scratch.path,
            "PATH": Workspace.searchPath,
            "TMPDIR": scratch.path,
            "XDG_CACHE_HOME": scratch.appendingPathComponent("cache").path,
            "XDG_CONFIG_HOME": scratch.appendingPathComponent("config").path,
            "XDG_DATA_HOME": scratch.appendingPathComponent("data").path,
            "XDG_STATE_HOME": scratch.appendingPathComponent("state").path,
            "OPENCODE_DB": database.path,
            "OPENCODE_DISABLE_AUTOUPDATE": "1",
            "OPENCODE_DISABLE_CLAUDE_CODE": "1",
            "OPENCODE_DISABLE_PROJECT_CONFIG": "1",
        ]
        let (data, status) = try IdentityProbe.read(process, seconds: 10)
        guard status == 0 else { throw failure }
        return data
    }
}
