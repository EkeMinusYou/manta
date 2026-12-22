import Foundation
import SQLite3
import Testing

@testable import Manta

struct GoIdentityTests {
    private let fakeKey = "oc_sk_manta_fictional"

    @Test func readsTheActiveGoKeyAndPassesItOnlyToTheRuntimeEnvironment() throws {
        let fixture = try Fixture(export: """
            [
              {"integrationID":"opencode-go","label":"Inactive","active":false,"value":{"type":"key","key":"oc_sk_inactive_fictional"}},
              {"integrationID":"opencode-go","label":"Work Go","active":true,"value":{"type":"key","key":"\(fakeKey)"}}
            ]
            """)
        defer { fixture.remove() }

        let identity = try GoIdentity.discover(directory: fixture.source, executable: fixture.executable)
        #expect(identity.label == "Work Go")
        #expect(identity.subject.count == 64)
        #expect(!identity.subject.contains(fakeKey))

        var environment = ["XDG_DATA_HOME": fixture.destination.path]
        try GoIdentity.configure(
            directory: fixture.source, executable: fixture.executable,
            subject: identity.subject, environment: &environment
        )
        #expect(environment["OPENCODE_API_KEY"] == fakeKey)
        #expect(!FileManager.default.fileExists(atPath: fixture.destination.path))

        try Fixture.createDatabase(in: fixture.destination)
        environment.removeValue(forKey: "OPENCODE_API_KEY")
        try GoIdentity.configure(
            directory: fixture.source, executable: fixture.executable,
            subject: identity.subject, environment: &environment
        )
        #expect(environment["OPENCODE_API_KEY"] == fakeKey)
    }

    @Test func rejectsAChangedActiveKeyAndSavedCredentialsInTheRuntimeDatabase() throws {
        let fixture = try Fixture(
            export: """
                [{"integrationID":"opencode-go","label":"Work","active":true,"value":{"type":"key","key":"\(fakeKey)"}}]
                """,
            listing: #"[{"id":"opencode","connections":[{"type":"credential","label":"Existing"}]}]"#
        )
        defer { fixture.remove() }
        var environment = ["XDG_DATA_HOME": fixture.destination.path]
        #expect(throws: WorkspaceError.self) {
            try GoIdentity.configure(
                directory: fixture.source, executable: fixture.executable,
                subject: "a-different-key", environment: &environment
            )
        }
        #expect(environment["OPENCODE_API_KEY"] == nil)

        let identity = try GoIdentity.discover(directory: fixture.source, executable: fixture.executable)
        try Fixture.createDatabase(in: fixture.destination)
        #expect(throws: WorkspaceError.self) {
            try GoIdentity.configure(
                directory: fixture.source, executable: fixture.executable,
                subject: identity.subject, environment: &environment
            )
        }
        #expect(environment["OPENCODE_API_KEY"] == nil)
    }

    @Test func rejectsForeignOrUnsupportedCredentialsWithoutIncludingTheirValuesInErrors() throws {
        for (integration, type) in [("opencode", "key"), ("opencode-go", "oauth")] {
            let fixture = try Fixture(export: """
                [{"integrationID":"\(integration)","label":"Unexpected","active":true,"value":{"type":"\(type)","key":"\(fakeKey)"}}]
                """)
            defer { fixture.remove() }
            do {
                _ = try GoIdentity.discover(directory: fixture.source, executable: fixture.executable)
                Issue.record("An unsupported credential was accepted.")
            } catch {
                #expect(error is WorkspaceError)
                #expect(error.localizedDescription.contains("API キー"))
                #expect(!error.localizedDescription.contains(fakeKey))
            }
        }
    }

    @MainActor @Test func sharesOnlyTheSelectedConsoleAccountAndOrganization() throws {
        let fixture = try Fixture(export: "[]")
        defer { fixture.remove() }
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        let file = fixture.source.appendingPathComponent("opencode/opencode.db")
        try #require(sqlite3_open(file.path, &db) == SQLITE_OK)
        let setup = """
            CREATE TABLE credential(integration_id TEXT, active INTEGER, value TEXT);
            INSERT INTO credential VALUES ('opencode',0,'{"type":"oauth","access":"sample","refresh":"fake",
              "metadata":{"server":"https://opencode.ai/console","accountID":"user-1","orgID":"org-1",
              "email":"go@example.com","orgName":"Studio"}}'), ('other',1,'{"type":"oauth"}');
            """
        try #require(sqlite3_exec(db, setup, nil, nil, nil) == SQLITE_OK)
        #expect(GoIdentity.consoleIdentity(directory: fixture.source) == nil)
        try #require(sqlite3_exec(db, "UPDATE credential SET active=1", nil, nil, nil) == SQLITE_OK)
        let result = CLIAccounts.scan(home: fixture.root, environment: ["XDG_DATA_HOME": fixture.source.path]) {
            $0 == .go ? fixture.executable : nil
        }
        let link = try #require(result.links.first)
        #expect(link.sharesOpenCode)
        #expect(link.label == "go@example.com · Studio")
        #expect(!String(decoding: try JSONEncoder().encode(link), as: UTF8.self).contains("sample"))
        var environment = AgentRun.environment(link.account(), home: fixture.destination)
        try link.configure(.go, executable: fixture.executable, environment: &environment)
        #expect(environment["OPENCODE_DB"] == file.path)
        #expect(environment["XDG_DATA_HOME"] == fixture.source.path)
        #expect(environment["OPENCODE_API_KEY"] == nil)
        let account = link.account()
        try FileManager.default.createDirectory(at: AgentRun.accountDirectory(account, home: fixture.root),
                                                withIntermediateDirectories: true)
        let usage = try QuotaReader.read(account, home: fixture.root, executable: fixture.executable)
        #expect(usage.windows.first?.usedPercent == 42)
        let store = Store(home: fixture.destination, executable: { _ in nil })
        let legacy = Account(provider: .go, name: "legacy")
        store.addAccount(legacy)
        let bot = try #require(store.mainBot)
        store.navigate(.chat)
        try #require(store.setChatChoice(legacy.chatDefault))
        #expect(!store.canReplaceLegacyGo(legacy))
        let primary = Account(provider: .codex, name: "default")
        store.addAccount(primary)
        try #require(store.setChatChoice(primary.chatDefault))
        var configured = try #require(store.mainBot)
        configured.worker = primary.chatDefault
        configured.allowed = [primary.id, legacy.id]
        try #require(store.saveBot(configured))
        #expect(throws: MantaError.self) {
            try store.replaceLegacyGo(legacy, for: "wrong-bot", with: link)
        }
        try store.replaceLegacyGo(legacy, for: bot.id, with: link)
        #expect(store.mainBot?.main == primary.chatDefault)
        #expect(store.mainBot?.worker == primary.chatDefault)
        #expect(store.usageAccounts.map(\.link) == [nil, link])
        #expect(store.accounts.contains(legacy))
        func update(_ sql: String) throws {
            try #require(sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK)
        }
        try update("UPDATE credential SET value=replace(value,'sample','rotated')")
        try link.verifyOpenCode()
        try update("INSERT INTO credential VALUES ('opencode-go',1,'{}')")
        #expect(throws: MantaError.self) { try link.verifyOpenCode() }
        try update("DELETE FROM credential WHERE integration_id='opencode-go'")
        try update("UPDATE credential SET value=replace(value,'org-1','org-2')")
        #expect(throws: MantaError.self) {
            try link.configure(.go, executable: fixture.executable, environment: &environment)
        }
        try update("UPDATE credential SET value=replace(replace(value,'org-2','org-1'),'user-1','user-2')")
        #expect(throws: MantaError.self) { try link.verifyOpenCode() }
        try update("UPDATE credential SET active=0")
        #expect(throws: MantaError.self) { try link.verifyOpenCode() }
    }

    private struct Fixture {
        let root: URL
        let source: URL
        let destination: URL
        let executable: URL

        init(export: String, listing: String = "[]") throws {
            let fm = FileManager.default
            root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            source = root.appendingPathComponent("source")
            destination = root.appendingPathComponent("destination")
            executable = root.appendingPathComponent("opencode")
            try Self.createDatabase(in: source)
            let script = #"""
                #!/bin/sh
                if [ "$*" = 'api --standalone GET /api/experimental/usage/limits' ]; then
                    [ "$OPENCODE_DB" = "$XDG_DATA_HOME/opencode/opencode.db" ] || exit 2
                    [ -z "$OPENCODE_API_KEY" ] || exit 2
                    echo '{"data":{"go":{"rolling":{"percent":42}}}}'
                    exit 0
                fi
                [ "$HOME" -ef "$PWD" ] && [ "$XDG_DATA_HOME" = "$HOME/data" ] || exit 2
                [ -z "$OPENCODE_API_KEY" ] && [ -z "$OPENCODE_GO_API_KEY" ] || exit 2
                case "$*" in
                  'auth export opencode-go --standalone')
                    case "$OPENCODE_DB" in */source/opencode/opencode.db) ;; *) exit 2 ;; esac
                    cat <<'EXPORT'
                \#(export)
                EXPORT
                    ;;
                  'auth list --format json --standalone')
                    case "$OPENCODE_DB" in */destination/opencode/opencode.db) ;; *) exit 2 ;; esac
                    cat <<'LIST'
                \#(listing)
                LIST
                    ;;
                  *) exit 2 ;;
                esac
                """#
            try script.write(to: executable, atomically: true, encoding: .utf8)
            try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: executable.path)
        }

        static func createDatabase(in data: URL) throws {
            let directory = data.appendingPathComponent("opencode")
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try Data().write(to: directory.appendingPathComponent("opencode.db"))
        }

        func remove() {
            try? FileManager.default.removeItem(at: root)
        }
    }
}
