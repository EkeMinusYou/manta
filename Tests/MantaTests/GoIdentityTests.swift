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

    @Test func detectsOnlyActiveConsoleOAuthWithoutOfferingItAsAGoKey() throws {
        let fixture = try Fixture(export: "[]")
        defer { fixture.remove() }
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        let file = fixture.source.appendingPathComponent("opencode/opencode.db")
        try #require(sqlite3_open(file.path, &db) == SQLITE_OK)
        let setup = """
            CREATE TABLE credential(integration_id TEXT, active INTEGER, value TEXT);
            INSERT INTO credential VALUES ('opencode',0,'{"type":"oauth"}'),
              ('other',1,'{"type":"oauth"}'), ('opencode',1,'{"type":"key"}');
            """
        try #require(sqlite3_exec(db, setup, nil, nil, nil) == SQLITE_OK)
        #expect(!GoIdentity.hasConsoleLogin(directory: fixture.source))
        try #require(sqlite3_exec(db, "UPDATE credential SET active=1", nil, nil, nil) == SQLITE_OK)
        let result = CLIAccounts.scan(home: fixture.root, environment: ["XDG_DATA_HOME": fixture.source.path]) {
            $0 == .go ? fixture.executable : nil
        }
        #expect(result.consoleOnly)
        #expect(result.links.isEmpty)
        #expect(!result.unavailable.contains { $0.contains("OpenCode") })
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
