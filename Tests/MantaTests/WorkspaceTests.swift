import Foundation
import Testing
@testable import Manta

struct WorkspaceTests {
    @Test func ordinaryFolderIsUsedInPlaceWithoutInitializingGit() throws {
        let base = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: base) }
        let project = base.appendingPathComponent("Ordinary Folder")
        try FileManager.default.createDirectory(at: project, withIntermediateDirectories: false)
        var job = Job(botID: "bot", project: Project(path: project.path), choice: Choice(), prompt: "")
        let cwd = try Workspace.prepare(job: job, home: base)
        #expect(cwd.path == project.path)
        #expect(!FileManager.default.fileExists(atPath: project.appendingPathComponent(".git").path))
        job.path = cwd.path
        #expect(try Workspace.validate(job: job, home: base).path == project.path)
        job.path = base.path
        #expect(throws: (any Error).self) { try Workspace.validate(job: job, home: base) }
    }

    @Test func replacedProjectCannotRedirectANewOrResumedWorker() throws {
        let base = try temporaryDirectory()
        let files = FileManager.default
        defer { try? files.removeItem(at: base) }
        let folder = base.appendingPathComponent("Allowed")
        let elsewhere = base.appendingPathComponent("Elsewhere")
        try files.createDirectory(at: folder, withIntermediateDirectories: false)
        var job = Job(botID: "bot", project: Project(folder: folder), choice: Choice(), prompt: "")
        job.path = try Workspace.prepare(job: job, home: base).path
        try files.moveItem(at: folder, to: elsewhere)
        try files.createSymbolicLink(at: folder, withDestinationURL: elsewhere)
        #expect(throws: WorkspaceError.self) { try Workspace.validate(job: job, home: base) }
        job.path = nil
        #expect(throws: WorkspaceError.self) { try Workspace.prepare(job: job, home: base) }
        job.project = Project(folder: folder)
        #expect(try Workspace.prepare(job: job, home: base).path == elsewhere.path)
    }

    @Test func separateJobsUseSeparateGitWorktrees() throws {
        let base = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: base) }
        let repo = base.appendingPathComponent("Example Repo")
        let home = base.appendingPathComponent("Manta Data")
        try FileManager.default.createDirectory(at: repo, withIntermediateDirectories: false)
        try git(["init", "-b", "main"], at: repo)
        let subfolder = repo.appendingPathComponent("Nested Project")
        try FileManager.default.createDirectory(at: subfolder, withIntermediateDirectories: false)
        try "main".write(to: subfolder.appendingPathComponent("file.txt"), atomically: true, encoding: .utf8)
        try git(["add", "."], at: repo)
        try git(["commit", "-m", "Fixture"], at: repo)
        let hook = repo.appendingPathComponent(".git/hooks/post-checkout")
        try FileManager.default.createDirectory(at: hook.deletingLastPathComponent(), withIntermediateDirectories: true)
        try "#!/bin/sh\nexit 70\n".write(to: hook, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: hook.path)

        var first = Job(botID: "bot", project: Project(path: subfolder.path), choice: Choice(), prompt: "")
        let second = Job(botID: "bot", project: first.project, choice: Choice(), prompt: "")
        let one = try Workspace.prepare(job: first, home: home)
        let two = try Workspace.prepare(job: second, home: home)
        #expect(one.path != two.path)
        #expect(one.lastPathComponent == subfolder.lastPathComponent)
        try "first job".write(to: one.appendingPathComponent("file.txt"), atomically: true, encoding: .utf8)
        #expect(try String(contentsOf: subfolder.appendingPathComponent("file.txt"), encoding: .utf8) == "main")
        #expect(try String(contentsOf: two.appendingPathComponent("file.txt"), encoding: .utf8) == "main")

        first.path = one.path
        #expect(try Workspace.validate(job: first, home: home).path == one.path)
        first.path = two.path
        #expect(throws: (any Error).self) { try Workspace.validate(job: first, home: home) }
        #expect(throws: (any Error).self) { try Workspace.prepare(job: first, home: home) }
    }

    @Test func corruptedGitMetadataDoesNotTurnARepositoryIntoAnOrdinaryFolder() throws {
        let base = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: base) }
        let project = base.appendingPathComponent("Repo")
        try FileManager.default.createDirectory(at: project, withIntermediateDirectories: false)
        try FileManager.default.createDirectory(
            at: project.appendingPathComponent(".git"), withIntermediateDirectories: false
        )
        let job = Job(botID: "bot", project: Project(path: project.path), choice: Choice(), prompt: "")
        #expect(throws: (any Error).self) { try Workspace.prepare(job: job, home: base) }
    }

    @Test func codexLoginUsesTheAccountHomeAndQuotesShellArguments() throws {
        let base = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: base) }
        let home = base.appendingPathComponent("Manta ' Data")
        let account = Account(provider: .codex, name: "work")
        let folder = AgentRun.accountDirectory(account, home: home)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let binary = base.appendingPathComponent("fake ' codex")
        try """
        #!/bin/sh
        printf '%s\\n' "$CODEX_HOME" "$PWD" "$@" > received.txt
        """.write(to: binary, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: binary.path)
        let scriptDir = base.appendingPathComponent("Script")
        try FileManager.default.createDirectory(at: scriptDir, withIntermediateDirectories: false)
        let script = scriptDir.appendingPathComponent("Manta Login.command")
        try Workspace.loginScript(account: account, home: home, folder: folder, binary: binary)
            .write(to: script, atomically: true, encoding: .utf8)

        let command = Process()
        command.executableURL = URL(fileURLWithPath: "/bin/sh")
        command.arguments = [script.path]
        try command.run()
        command.waitUntilExit()
        #expect(command.terminationStatus == 0)
        let lines = try String(contentsOf: folder.appendingPathComponent("received.txt"), encoding: .utf8)
        let received = lines.split(separator: "\n").map(String.init)
        #expect(received.first == folder.path)
        #expect(received.dropFirst(2).elementsEqual(["-c", "cli_auth_credentials_store=\"file\"", "login"]))
        let cwd = try #require(received.dropFirst().first)
        #expect(URL(fileURLWithPath: cwd).resolvingSymlinksInPath().path == folder.resolvingSymlinksInPath().path)
    }

    private func temporaryDirectory() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent("Manta-Workspace-Test-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        return folder
    }

    private func git(_ arguments: [String], at folder: URL) throws {
        let command = Process()
        command.executableURL = URL(fileURLWithPath: "/usr/bin/git")
        command.arguments = [
            "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
            "-c", "user.name=Manta", "-c", "user.email=fixture@localhost"
        ] + arguments
        command.currentDirectoryURL = folder
        try command.run()
        command.waitUntilExit()
        if command.terminationStatus != 0 { throw CocoaError(.fileWriteUnknown) }
    }
}
