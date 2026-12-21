import Foundation
import Testing
@testable import Manta

struct TaskDirectoryTests {
    @Test func taskFolderReferenceKeepsTheProjectEncoding() throws {
        let decoder = JSONDecoder()
        let legacy = try decoder.decode(Project.self, from: Data(#"{"path":"/tmp/@task"}"#.utf8))
        #expect(!legacy.isTaskFolder)
        #expect(legacy.name == "@task")
        let decoded = try decoder.decode(Project.self, from: JSONEncoder().encode(Project.taskFolder))
        #expect(decoded == .taskFolder)
        #expect(decoded.isTaskFolder)
        #expect(decoded.name == "専用フォルダ")
        #expect(!decoded.path.hasPrefix("/"))
    }

    @Test func eachWorkerGetsAnIndependentPrivateFolderAndCanResume() throws {
        let (home, files) = try fixture()
        defer { try? files.removeItem(at: home) }
        try files.createDirectory(at: home.appendingPathComponent(".git"), withIntermediateDirectories: false)
        var first = job()
        var second = job()
        let one = try Workspace.prepare(job: first, home: home)
        let two = try Workspace.prepare(job: second, home: home)
        let tasks = home.appendingPathComponent("tasks")
        #expect(one.path == tasks.appendingPathComponent(first.id).path)
        #expect(two.path == tasks.appendingPathComponent(second.id).path)
        #expect(one.path != two.path)
        for folder in [tasks, one, two] {
            let attributes = try files.attributesOfItem(atPath: folder.path)
            let permissions = try #require(attributes[.posixPermissions] as? Int)
            #expect(permissions & 0o077 == 0)
        }

        let file = one.appendingPathComponent("notes.txt")
        try "result".write(to: file, atomically: true, encoding: .utf8)
        #expect(throws: WorkspaceError.self) { try Workspace.prepare(job: first, home: home) }
        #expect(try String(contentsOf: file, encoding: .utf8) == "result")
        #expect(try files.contentsOfDirectory(atPath: two.path).isEmpty)
        first.path = one.path
        second.path = two.path
        #expect(try Workspace.validate(job: first, home: home).path == one.path)
        #expect(try Workspace.validate(job: second, home: home).path == two.path)
        #expect(Workspace.cleanup(job: first, home: home, remove: true) == .notWorktree)
        #expect(files.fileExists(atPath: file.path))
    }

    @Test func otherJobsProfilesAndAlternateSpellingsCannotBeResumed() throws {
        let (home, files) = try fixture()
        defer { try? files.removeItem(at: home) }
        let profile = home.appendingPathComponent("second-profile")
        var original = job()
        let current = try Workspace.prepare(job: original, home: home)
        let other = try Workspace.prepare(job: job(), home: home)
        let otherProfileFolder = try Workspace.prepare(job: original, home: profile)
        let alias = home.appendingPathComponent("alias")
        try files.createSymbolicLink(at: alias, withDestinationURL: current)

        original.path = current.path
        #expect(throws: WorkspaceError.self) { try Workspace.validate(job: original, home: profile) }
        for invalid in [other.path, otherProfileFolder.path, alias.path, current.path + "/../" + original.id] {
            original.path = invalid
            #expect(throws: WorkspaceError.self) { try Workspace.validate(job: original, home: home) }
        }

        original.id = "../profile"
        original.path = nil
        #expect(throws: WorkspaceError.self) { try Workspace.prepare(job: original, home: home) }
    }

    @Test func symlinkedOrSharedTaskFoldersAreRejected() throws {
        let (home, files) = try fixture()
        defer { try? files.removeItem(at: home) }
        var worker = job()
        let folder = try Workspace.prepare(job: worker, home: home)
        let tasks = folder.deletingLastPathComponent()
        worker.path = folder.path

        try files.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder.path)
        #expect(throws: WorkspaceError.self) { try Workspace.validate(job: worker, home: home) }
        try files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)

        let movedTasks = home.appendingPathComponent("moved-tasks")
        try files.moveItem(at: tasks, to: movedTasks)
        try files.createSymbolicLink(at: tasks, withDestinationURL: movedTasks)
        #expect(throws: WorkspaceError.self) { try Workspace.prepare(job: job(), home: home) }
        #expect(throws: WorkspaceError.self) { try Workspace.validate(job: worker, home: home) }
        try files.removeItem(at: tasks)
        try files.moveItem(at: movedTasks, to: tasks)

        let movedFolder = home.appendingPathComponent("moved-worker")
        try files.moveItem(at: folder, to: movedFolder)
        try files.createSymbolicLink(at: folder, withDestinationURL: movedFolder)
        #expect(throws: WorkspaceError.self) { try Workspace.validate(job: worker, home: home) }
        worker.path = nil
        #expect(throws: WorkspaceError.self) { try Workspace.prepare(job: worker, home: home) }

        try files.removeItem(at: movedFolder)
        #expect(throws: WorkspaceError.self) { try Workspace.prepare(job: worker, home: home) }
    }

    private func job() -> Job {
        Job(botID: "bot", project: .taskFolder, choice: Choice(), prompt: "")
    }

    private func fixture() throws -> (URL, FileManager) {
        let files = FileManager.default
        let home = files.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent("Manta-Tasks-" + UUID().uuidString, isDirectory: true)
        try files.createDirectory(at: home, withIntermediateDirectories: false)
        return (home, files)
    }
}
