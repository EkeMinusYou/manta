import Foundation
import XCTest
@testable import Manta

final class ClaudeIdentityTests: XCTestCase {
    private let organization = "a6a4a2a4-7d42-441d-ac04-c72e4e14f810"

    func testDiscoverAndConfigureReuseOnlyTheSelectedCredentialStore() throws {
        let root = try temporaryDirectory()
        let source = root.appendingPathComponent("terminal")
        let destination = root.appendingPathComponent("manta")
        let executable = try fakeCLI(in: root, body: """
        [ "$USER" = "\(NSUserName())" ] || exit 1
        config=$CLAUDE_CONFIG_DIR
        if [ "$config" = '\(source.path)' ]; then
          [ "${CLAUDE_SECURESTORAGE_CONFIG_DIR+x}" != x ] || exit 1
        elif [ "$config" = '\(destination.path)' ]; then
          [ "$CLAUDE_SECURESTORAGE_CONFIG_DIR" = '\(source.path)' ] || exit 1
        else
          exit 1
        fi
        \(status(email: "Owner@example.test"))
        """)

        let identity = try ClaudeIdentity.discover(directory: source, executable: executable)
        XCTAssertEqual(identity.subject, "\(organization)/owner@example.test")
        XCTAssertEqual(identity.label, "Owner@example.test")

        var environment = ["USER": NSUserName(), "HOME": root.path, "CLAUDE_CONFIG_DIR": destination.path,
                           "CLAUDE_SECURESTORAGE_CONFIG_DIR": "/different-store"]
        try ClaudeIdentity.configure(directory: source, executable: executable,
                                     subject: identity.subject, environment: &environment)
        XCTAssertEqual(environment["CLAUDE_CONFIG_DIR"], destination.path)
        XCTAssertEqual(environment["CLAUDE_SECURESTORAGE_CONFIG_DIR"], source.path)
        XCTAssertEqual(environment["ANTHROPIC_CONFIG_DIR"], destination.appendingPathComponent("anthropic").path)
    }

    func testDefaultCredentialStoreRequiresAnExplicitEmptyOverride() throws {
        let root = try temporaryDirectory()
        let source = root.appendingPathComponent(".claude")
        let destination = root.appendingPathComponent("manta")
        let executable = try fakeCLI(in: root, body: """
        if [ "${CLAUDE_CONFIG_DIR+x}" != x ]; then
          [ "${CLAUDE_SECURESTORAGE_CONFIG_DIR+x}" != x ] || exit 1
          config="$HOME/.claude"
        else
          [ "${CLAUDE_SECURESTORAGE_CONFIG_DIR+x}" = x ] || exit 1
          [ -z "$CLAUDE_SECURESTORAGE_CONFIG_DIR" ] || exit 1
          config=$CLAUDE_CONFIG_DIR
        fi
        \(status(email: "owner@example.test"))
        """)

        var environment = ["HOME": root.path, "CLAUDE_CONFIG_DIR": destination.path]
        try ClaudeIdentity.configure(directory: source, executable: executable,
                                     subject: "\(organization)/owner@example.test", environment: &environment)
        XCTAssertEqual(environment["CLAUDE_SECURESTORAGE_CONFIG_DIR"], "")
    }

    func testConfigureRejectsAChangedSourceWithoutUsingTheDestination() throws {
        let root = try temporaryDirectory()
        let source = root.appendingPathComponent("terminal")
        let destination = root.appendingPathComponent("manta")
        let destinationProbe = root.appendingPathComponent("unexpected-destination-probe")
        let executable = try fakeCLI(in: root, body: """
        config=$CLAUDE_CONFIG_DIR
        if [ "$config" = '\(destination.path)' ]; then
          /usr/bin/touch '\(destinationProbe.path)'
        fi
        \(status(email: "another@example.test"))
        """)

        let initial = ["HOME": root.path, "CLAUDE_CONFIG_DIR": destination.path]
        var environment = initial
        XCTAssertThrowsError(try ClaudeIdentity.configure(directory: source, executable: executable,
                                                          subject: "\(organization)/owner@example.test", environment: &environment))
        XCTAssertEqual(environment, initial)
        XCTAssertFalse(FileManager.default.fileExists(atPath: destinationProbe.path))
    }

    func testConfigureRejectsAnOldStatusOrAnUnverifiedDestination() throws {
        let root = try temporaryDirectory()
        let source = root.appendingPathComponent("terminal")
        let destination = root.appendingPathComponent("manta")
        let failures = [
            status(email: "owner@example.test", configuration: ""),
            status(email: "owner@example.test", configuration: source.path),
            status(email: "another@example.test"),
            status(email: nil),
            status(email: "owner@example.test", includeOrganization: false),
            status(email: "owner@example.test", method: "oauth_token"),
            "echo fake-secret; echo second-fake-secret >&2; exit 1"
        ]

        for output in failures {
            let executable = try fakeCLI(in: root, body: """
            config=$CLAUDE_CONFIG_DIR
            if [ "$config" = '\(source.path)' ]; then
              \(status(email: "owner@example.test"))
            else
              \(output)
            fi
            """)
            let initial = ["HOME": root.path, "CLAUDE_CONFIG_DIR": destination.path]
            var environment = initial
            XCTAssertThrowsError(try ClaudeIdentity.configure(directory: source, executable: executable,
                                                              subject: "\(organization)/owner@example.test", environment: &environment)) {
                XCTAssertFalse($0.localizedDescription.contains("fake-secret"))
            }
            XCTAssertEqual(environment, initial)
        }
    }

    func testMissingIdentityInTheDestinationRequiresAWorkingStoreOverride() throws {
        let root = try temporaryDirectory()
        let source = root.appendingPathComponent("terminal")
        let destination = root.appendingPathComponent("manta")
        let noLogin = """
        printf '%s\\n' '{"loggedIn":false,"authMethod":"none","apiProvider":"firstParty","configDirectory":"'$config'"}'
        exit 1
        """
        let missingIdentity = status(email: nil, includeOrganization: false)
        let ignoredOverride = missingIdentity
        let unrelatedFailure = "exit 1"
        let initial = ["HOME": root.path, "CLAUDE_CONFIG_DIR": destination.path]
        for (probe, succeeds) in [(noLogin, true), (ignoredOverride, false), (unrelatedFailure, false)] {
            let executable = try fakeCLI(in: root, body: """
            config=$CLAUDE_CONFIG_DIR
            if [ "$config" = '\(source.path)' ]; then
              \(status(email: "owner@example.test"))
            elif [ "$CLAUDE_SECURESTORAGE_CONFIG_DIR" = '\(source.path)' ]; then
              \(missingIdentity)
            else
              case "$CLAUDE_SECURESTORAGE_CONFIG_DIR" in
                '\(destination.path)/.auth-check-'*) ;;
                *) exit 2 ;;
              esac
              \(probe)
            fi
            """)
            var environment = initial
            if succeeds {
                try ClaudeIdentity.configure(directory: source, executable: executable,
                                             subject: "\(organization)/owner@example.test", environment: &environment)
                XCTAssertEqual(environment["CLAUDE_SECURESTORAGE_CONFIG_DIR"], source.path)
            } else {
                XCTAssertThrowsError(try ClaudeIdentity.configure(directory: source, executable: executable,
                                                                  subject: "\(organization)/owner@example.test", environment: &environment))
                XCTAssertEqual(environment, initial)
            }
        }
    }

    private func status(email: String?, method: String = "claude.ai", configuration: String? = nil,
                        includeOrganization: Bool = true) -> String {
        let config = configuration.map { $0.isEmpty ? "" : ",\"configDirectory\":\"\($0)\"" }
            ?? ",\"configDirectory\":\"'$config'\""
        let account = email.map { ",\"email\":\"\($0)\"" } ?? ""
        let org = includeOrganization ? ",\"orgId\":\"\(organization)\"" : ""
        return "printf '%s\\n' '{\"loggedIn\":true,\"authMethod\":\"\(method)\",\"apiProvider\":\"firstParty\"\(org)\(account)\(config)}'"
    }

    private func temporaryDirectory() throws -> URL {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        addTeardownBlock { try FileManager.default.removeItem(at: directory) }
        return directory
    }

    private func fakeCLI(in root: URL, body: String) throws -> URL {
        let executable = root.appendingPathComponent(UUID().uuidString)
        let script = """
        #!/bin/sh
        [ "$*" = 'auth status --json' ] || exit 1
        \(body)
        """
        try script.write(to: executable, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: executable.path)
        return executable
    }
}
