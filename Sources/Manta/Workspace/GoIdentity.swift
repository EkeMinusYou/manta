import CryptoKit
import Foundation
import SQLite3

enum GoIdentity {
    private static let integrationID = "opencode-go"

    static func hasConsoleLogin(directory: URL) -> Bool {
        guard let file = try? database(in: directory) else { return false }
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard let parent = realpath(file.deletingLastPathComponent().path, nil) else { return false }
        defer { free(parent) }
        let path = URL(fileURLWithPath: String(cString: parent)).appendingPathComponent(file.lastPathComponent)
        guard sqlite3_open_v2(path.path, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOFOLLOW, nil) == SQLITE_OK else {
            return false
        }
        let query = """
            SELECT 1 FROM credential
            WHERE integration_id = 'opencode' AND active = 1
              AND json_extract(value, '$.type') = 'oauth'
            LIMIT 1
            """
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(db, query, -1, &statement, nil) == SQLITE_OK else { return false }
        return sqlite3_step(statement) == SQLITE_ROW
    }

    static func discover(directory: URL, executable: URL) throws -> (subject: String, label: String) {
        let credential = try selectedKey(directory: directory, executable: executable)
        return (credential.subject, credential.label)
    }

    static func configure(
        directory: URL, executable: URL, subject: String, environment: inout [String: String]
    ) throws {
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
