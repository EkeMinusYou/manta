import Foundation
import Testing
@testable import Manta

struct WorkspaceCleanupTests {
    @Test func previewsAndRemovesOnlyTheCleanWorkerCheckout() throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let job = try fixture.worker()
        let checkout = fixture.checkout(job)
        let parallel = try fixture.worker()
        #expect(fixture.cleanup(job) == .eligible)
        #expect(FileManager.default.fileExists(atPath: checkout.path))
        #expect(fixture.cleanup(job, remove: true) == .removed)
        #expect(!FileManager.default.fileExists(atPath: checkout.path))
        let worktrees = try fixture.git(["worktree", "list", "--porcelain"])
        #expect(!worktrees.contains("worktrees/" + job.id))
        #expect(worktrees.contains("worktrees/" + parallel.id))
        let branches = try fixture.git(["branch", "--list", "manta/*"])
        #expect(!branches.contains(job.id.lowercased()))
        #expect(branches.contains(parallel.id.lowercased()))
        #expect(try String(contentsOf: fixture.project.appendingPathComponent("tracked.txt"), encoding: .utf8) == "initial")
    }

    @Test(arguments: ["tracked.txt", "untracked.txt", ".env"])
    func rechecksEveryLocalFileAfterPreview(file: String) throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let job = try fixture.worker()
        #expect(fixture.cleanup(job) == .eligible)
        let changed = try #require(job.path).appending("/" + file)
        try "keep local".write(toFile: changed, atomically: true, encoding: .utf8)
        #expect(fixture.cleanup(job, remove: true).isKept)
        #expect(try String(contentsOfFile: changed, encoding: .utf8) == "keep local")
    }

    @Test(arguments: ["--assume-unchanged", "--skip-worktree"])
    func preservesFilesHiddenFromGitStatus(flag: String) throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let job = try fixture.worker()
        let folder = fixture.checkout(job)
        _ = try fixture.git(["update-index", flag, "Nested Project/tracked.txt"], at: folder)
        let changed = try #require(job.path).appending("/tracked.txt")
        try "hidden change".write(toFile: changed, atomically: true, encoding: .utf8)
        #expect(try fixture.git(["status", "--porcelain"], at: folder) == "")
        #expect(fixture.cleanup(job, remove: true).isKept)
        #expect(try String(contentsOfFile: changed, encoding: .utf8) == "hidden change")
    }

    @Test func protectsActiveQueuedLockedAndForeignWorktrees() throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let job = try fixture.worker()
        let parallel = try fixture.worker()
        var altered = job
        altered.path = parallel.path
        #expect(fixture.cleanup(altered, remove: true).isKept)
        altered = job
        altered.status = "実行中"
        #expect(fixture.cleanup(altered, remove: true).isKept)
        altered = job
        altered.queued = ["Keep working"]
        #expect(fixture.cleanup(altered, remove: true).isKept)
        _ = try fixture.git(["worktree", "lock", fixture.checkout(job).path])
        #expect(fixture.cleanup(job, remove: true).isKept)
        #expect(FileManager.default.fileExists(atPath: fixture.checkout(job).path))
        #expect(FileManager.default.fileExists(atPath: fixture.checkout(parallel).path))
    }

    @Test func keepsUniqueCommitsAndRemovesMergedWork() throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let job = try fixture.worker()
        let checkout = fixture.checkout(job)
        _ = try fixture.git(["commit", "--allow-empty", "-m", "Worker commit"], at: checkout)
        #expect(fixture.cleanup(job, remove: true).isKept)
        _ = try fixture.git(["merge", "--ff-only", "manta/" + job.id.lowercased()])
        #expect(fixture.cleanup(job, remove: true) == .removed)
    }

    @Test func keepsACommitThatOnlyTheWorktreeReflogCanRecover() throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let job = try fixture.worker()
        let checkout = fixture.checkout(job)
        _ = try fixture.git(["switch", "--detach", "HEAD"], at: checkout)
        _ = try fixture.git(["commit", "--allow-empty", "-m", "Detached worker commit"], at: checkout)
        let commit = try fixture.git(["rev-parse", "HEAD"], at: checkout)
        _ = try fixture.git(["switch", "manta/" + job.id.lowercased()], at: checkout)
        #expect(!(try fixture.git(["reflog", "show", "--format=%H", "refs/heads/manta/" + job.id.lowercased()],
                                   at: checkout)).contains(commit))
        #expect(fixture.cleanup(job, remove: true).isKept)
        #expect((try fixture.git(["reflog", "show", "--format=%H", "HEAD"], at: checkout)).contains(commit))
    }

    @Test func keepsACommitThatOnlyTheBranchReflogCanRecover() throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let job = try fixture.worker()
        let checkout = fixture.checkout(job)
        let ref = "refs/heads/manta/" + job.id.lowercased()
        let head = try fixture.git(["rev-parse", "HEAD"])
        let commit = try fixture.git(["commit-tree", "HEAD^{tree}", "-p", head, "-m", "Recoverable branch commit"])
        _ = try fixture.git(["update-ref", ref, commit])
        _ = try fixture.git(["update-ref", ref, head])
        #expect(!(try fixture.git(["reflog", "show", "--format=%H", "HEAD"], at: checkout)).contains(commit))
        #expect(fixture.cleanup(job, remove: true).isKept)
        #expect((try fixture.git(["reflog", "show", "--format=%H", ref])).contains(commit))
    }

    @Test func keepsAWorkerBranchCheckedOutInTwoWorktrees() throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let job = try fixture.worker()
        let parallel = try fixture.worker()
        _ = try fixture.git(["switch", "--ignore-other-worktrees", "manta/" + job.id.lowercased()],
                            at: fixture.checkout(parallel))
        #expect(fixture.cleanup(job, remove: true).isKept)
        #expect(FileManager.default.fileExists(atPath: fixture.checkout(job).path))
        #expect(FileManager.default.fileExists(atPath: fixture.checkout(parallel).path))
    }

    @Test func keepsAnInProgressGitOperation() throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let job = try fixture.worker()
        _ = try fixture.git(["commit", "--allow-empty", "-m", "Upstream commit"])
        _ = try fixture.git(["merge", "--no-ff", "--no-commit", "main"], at: fixture.checkout(job))
        #expect(fixture.cleanup(job, remove: true).isKept)
        #expect(FileManager.default.fileExists(atPath: fixture.checkout(job).path))
    }

    @Test func keepsWorktreesWithSubmodules() throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let head = try fixture.git(["rev-parse", "HEAD"])
        _ = try fixture.git(["update-index", "--add", "--cacheinfo", "160000,\(head),dependency"])
        _ = try fixture.git(["commit", "-m", "Add a submodule entry"])
        let job = try fixture.worker()
        #expect(fixture.cleanup(job, remove: true).isKept)
        #expect(FileManager.default.fileExists(atPath: fixture.checkout(job).path))
    }

    @Test func skipsRepositoryFiltersAndOrdinaryFolders() throws {
        let fixture = try Fixture()
        defer { fixture.tearDown() }
        let job = try fixture.worker()
        _ = try fixture.git(["config", "filter.fixture.clean", "exit 92"])
        #expect(fixture.cleanup(job, remove: true) == .kept("外部 Git フィルタが設定されています。"))
        let directory = fixture.base.appendingPathComponent("Ordinary Folder")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        let note = directory.appendingPathComponent("notes.txt")
        try "ordinary".write(to: note, atomically: true, encoding: .utf8)
        var ordinary = Job(botID: job.botID, project: Project(path: directory.path), choice: Choice(), prompt: "")
        ordinary.status = "完了"
        ordinary.path = directory.path
        #expect(fixture.cleanup(ordinary, remove: true) == .notWorktree)
        #expect(try String(contentsOf: note, encoding: .utf8) == "ordinary")
    }

    private struct Fixture {
        let base: URL
        let repo: URL
        let home: URL
        let project: URL

        init() throws {
            base = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
                .appendingPathComponent("Manta-Worktree-Cleanup-Test-" + UUID().uuidString)
            repo = base.appendingPathComponent("Example Repo")
            home = base.appendingPathComponent("Manta Data")
            project = repo.appendingPathComponent("Nested Project")
            do {
                try FileManager.default.createDirectory(at: project, withIntermediateDirectories: true)
                _ = try git(["init", "-b", "main"])
                _ = try git(["config", "core.logAllRefUpdates", "true"])
                try "initial".write(to: project.appendingPathComponent("tracked.txt"), atomically: true, encoding: .utf8)
                try ".env\n".write(to: repo.appendingPathComponent(".gitignore"), atomically: true, encoding: .utf8)
                _ = try git(["add", "."])
                _ = try git(["commit", "-m", "Fixture"])
            } catch {
                tearDown()
                throw error
            }
        }

        func tearDown() { try? FileManager.default.removeItem(at: base) }

        func checkout(_ job: Job) -> URL { home.appendingPathComponent("worktrees/" + job.id) }

        func worker() throws -> Job {
            var job = Job(botID: "bot", project: Project(path: project.path), choice: Choice(), prompt: "")
            job.path = try Workspace.prepare(job: job, home: home).path
            job.status = "完了"
            return job
        }

        func cleanup(_ job: Job, remove: Bool = false) -> WorktreeCleanupOutcome {
            Workspace.cleanup(job: job, home: home, remove: remove)
        }

        func git(_ arguments: [String], at folder: URL? = nil) throws -> String {
            let command = Process()
            command.executableURL = URL(fileURLWithPath: "/usr/bin/git")
            command.arguments = [
                "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
                "-c", "user.name=Manta", "-c", "user.email=fixture@localhost"
            ] + arguments
            command.environment = [
                "PATH": "/usr/bin:/bin", "LC_ALL": "C", "GIT_CONFIG_GLOBAL": "/dev/null",
                "GIT_CONFIG_NOSYSTEM": "1"
            ]
            command.currentDirectoryURL = folder ?? repo
            let output = Pipe()
            command.standardOutput = output
            command.standardError = output
            try command.run()
            let data = output.fileHandleForReading.readDataToEndOfFile()
            command.waitUntilExit()
            let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .newlines)
            guard command.terminationStatus == 0 else { throw WorkspaceError(text) }
            return text
        }
    }
}

private extension WorktreeCleanupOutcome {
    var isKept: Bool {
        if case .kept = self { return true }
        return false
    }
}
