import Foundation
import Testing

@testable import Manta

@MainActor
struct WorktreeMaintenanceTests {
  @Test func oldSettingsAreOffAndManualCleanupUsesOnlyConfirmedCandidates() async throws {
    let fixture = try Fixture()
    defer { fixture.tearDown() }
    let store = fixture.store
    var old =
      try JSONSerialization.jsonObject(
        with: Data(contentsOf: fixture.home.appendingPathComponent("native.json")))
      as? [String: Any]
    old?.removeValue(forKey: "worktreeCleanupPolicy")
    old?.removeValue(forKey: "worktreeCleanupLastRun")
    try JSONSerialization.data(withJSONObject: try #require(old))
      .write(to: fixture.home.appendingPathComponent("native.json"))
    #expect(Store(home: fixture.home).worktreeCleanupPolicy == .init())
    let first = try fixture.job()
    let second = try fixture.job()
    let recent = try fixture.job(age: 6)
    let failed = try fixture.job(status: "失敗")
    let queued = try fixture.job(queued: ["続き"])
    let ordinary = fixture.ordinaryJob()
    let ids = Set([first.id, second.id, recent.id, failed.id, queued.id, ordinary.id])

    await store.cleanWorktrees(confirmedIDs: ids, now: fixture.now)
    #expect(store.worktreeCleanupLastRun == nil)
    #expect(fixture.exists(first))
    await store.previewWorktreeCleanup(now: fixture.now)
    let outcomes = Dictionary(
      uniqueKeysWithValues: store.worktreeCleanupRows.map { ($0.id, $0.outcome) })
    #expect(outcomes[first.id] == .eligible)
    #expect(outcomes[recent.id] == .kept("保持期間内です。"))
    #expect(outcomes[failed.id] == .kept("正常に完了していない作業のため保持します。"))
    #expect(outcomes[queued.id] == .kept("実行中または追加指示を保留中です。"))
    #expect(outcomes[ordinary.id] == nil)
    #expect(store.worktreeCleanupLastRun == nil)
    #expect(fixture.exists(first) && fixture.exists(second))

    await store.cleanWorktrees(confirmedIDs: [first.id, recent.id, ordinary.id], now: fixture.now)
    #expect(!fixture.exists(first))
    #expect(fixture.exists(second) && fixture.exists(recent) && fixture.exists(failed))
    #expect(fixture.exists(ordinary) && fixture.exists(queued))
    let loaded = Store(home: fixture.home)
    loaded.navigate(.conversation, botID: first.botID)
    let cleaned = try #require(loaded.jobs.first { $0.id == first.id })
    #expect(cleaned.cleanedAt != nil && cleaned.path == nil && cleaned.session == nil)
    #expect(cleaned.cleanupStartedAt == nil)
    #expect(cleaned.prompt == first.prompt && cleaned.log == first.log && cleaned.status == "完了")
    #expect(loaded.worktreeCleanupLastRun?.removedCount == 1)
    #expect(loaded.worktreeCleanupPolicy == .init())
    let continuation = cleaned.continuation(afterCleanup: "分かったことも記録して")
    #expect(
      continuation.id != cleaned.id && continuation.session == nil && continuation.path == nil)
    #expect(continuation.choice == cleaned.choice && continuation.project == cleaned.project)
    #expect(continuation.prompt == "分かったことも記録して")
    #expect(loaded.worktreeContinuationContext(for: continuation).contains(first.log))
  }

  @Test func manualCleanupRechecksChangesAndRevokedPermissions() async throws {
    let fixture = try Fixture()
    defer { fixture.tearDown() }
    let store = fixture.store
    let dirty = try fixture.job()
    let resumed = try fixture.job()
    let waiting = try fixture.job()
    await store.previewWorktreeCleanup(now: fixture.now)
    #expect(store.worktreeCleanupRows.allSatisfy { $0.outcome == .eligible })
    let dirtyFile = URL(fileURLWithPath: try #require(dirty.path)).appendingPathComponent(".env")
    try "retained".write(to: dirtyFile, atomically: true, encoding: .utf8)
    let index = try #require(store.library.jobs.firstIndex { $0.id == resumed.id })
    store.library.jobs[index].finishedAt = fixture.now
    await store.cleanWorktrees(confirmedIDs: [dirty.id, resumed.id], now: fixture.now)
    #expect(store.worktreeCleanupLastRun?.removedCount == 0)
    #expect(fixture.exists(dirty) && fixture.exists(resumed))
    #expect(try String(contentsOf: dirtyFile, encoding: .utf8) == "retained")
    #expect(
      store.worktreeCleanupRows.first { $0.id == resumed.id }?.outcome
        == .kept("作業の状態が変わりました。対象を確認し直してください。"))

    var bot = try #require(store.bot)
    bot.allowed = []
    bot.main = Choice()
    #expect(store.saveBot(bot))
    await store.cleanWorktrees(confirmedIDs: [waiting.id], now: fixture.now)
    #expect(fixture.exists(waiting))
    #expect(
      store.worktreeCleanupRows.first { $0.id == waiting.id }?.outcome
        == .kept("プロジェクトまたはアカウントの許可を確認できません。"))
  }

  @Test func sharedNestedFoldersStayAndCannotBeRegisteredDuringRemoval() async throws {
    let fixture = try Fixture()
    defer { fixture.tearDown() }
    let store = fixture.store
    let job = try fixture.job()
    let nested = URL(fileURLWithPath: try #require(job.path)).appendingPathComponent("nested")
    try FileManager.default.createDirectory(at: nested, withIntermediateDirectories: false)
    store.worktreeCleanupLock = WorktreeCleanupLock(
      job: job, root: try #require(WorktreeCleanupLock.root(for: job, home: fixture.home)))
    #expect(!store.addProject(nested))
    store.followUp(job.id, "あと一つ確認して")
    #expect(store.turns[job.id] == nil)
    store.worktreeCleanupLock = nil
    #expect(store.addProject(nested))
    await store.previewWorktreeCleanup(now: fixture.now)
    #expect(
      store.worktreeCleanupRows.first { $0.id == job.id }?.outcome
        == .kept("別のプロジェクトまたはワーカーが参照しています。"))
    await store.cleanWorktrees(confirmedIDs: [job.id], now: fixture.now)
    #expect(fixture.exists(job))
  }

  @Test func recurringCleanupIsOptInAndUsesOneHourlySweep() async throws {
    let fixture = try Fixture()
    defer { fixture.tearDown() }
    let store = fixture.store
    let original = try fixture.job()
    store.tickWorktreeCleanup(now: fixture.now)
    #expect(store.worktreeCleanupActivity == nil && fixture.exists(original))
    #expect(store.setWorktreeCleanupPolicy(.init(enabled: true, retentionDays: 0)))
    #expect(store.worktreeCleanupPolicy.retentionDays == 1)
    store.tickWorktreeCleanup(now: fixture.now)
    store.tickWorktreeCleanup(now: fixture.now)
    #expect(store.worktreeCleanupActivity == .automatic)
    try await waitForCleanup(store)
    #expect(!fixture.exists(original))
    #expect(store.worktreeCleanupLastRun?.removedCount == 1)
    let next = try fixture.job()
    store.tickWorktreeCleanup(now: fixture.now.addingTimeInterval(3_599))
    #expect(store.worktreeCleanupActivity == nil && fixture.exists(next))
    store.tickWorktreeCleanup(now: fixture.now.addingTimeInterval(3_600))
    try await waitForCleanup(store)
    #expect(!fixture.exists(next))
    let reloaded = Store(home: fixture.home)
    #expect(reloaded.worktreeCleanupPolicy == .init(enabled: true, retentionDays: 1))
    #expect(reloaded.worktreeCleanupLastRun?.removedCount == 1)
  }

  @Test func failureToSaveRemovalIntentLeavesWorktreeUntouched() async throws {
    let fixture = try Fixture()
    defer { fixture.tearDown() }
    let job = try fixture.job()
    await fixture.store.previewWorktreeCleanup(now: fixture.now)
    #expect(fixture.store.worktreeCleanupRows.first?.outcome == .eligible)
    let settings = fixture.home.appendingPathComponent("native.json")
    try FileManager.default.moveItem(
      at: settings, to: fixture.home.appendingPathComponent("native.backup.json"))
    try FileManager.default.createDirectory(at: settings, withIntermediateDirectories: false)
    await fixture.store.cleanWorktrees(confirmedIDs: [job.id], now: fixture.now)
    #expect(fixture.exists(job))
    #expect(fixture.store.worktreeCleanupRows.first?.outcome == .kept("整理の記録を保存できませんでした。"))
  }

  @Test func followUpOfCleanedJobStartsInAFreshCheckoutWithTheSameAccount() async throws {
    let fixture = try Fixture()
    defer { fixture.tearDown() }
    let job = try fixture.job()
    let store = fixture.store
    await store.previewWorktreeCleanup(now: fixture.now)
    await store.cleanWorktrees(confirmedIDs: [job.id], now: fixture.now)
    store.followUp(job.id, "続きを調べて")
    try await waitUntil { store.turns.isEmpty }
    let continuation = try #require(store.jobs.first { $0.previousJobID == job.id })
    #expect(continuation.id != job.id && continuation.choice == job.choice)
    #expect(continuation.session == nil && continuation.path != job.path)
    #expect(fixture.exists(continuation) && !fixture.exists(job))
    #expect(continuation.prompt == "続きを調べて")

    var bot = try #require(store.bot)
    bot.allowed = []
    bot.main = Choice()
    #expect(store.saveBot(bot))
    store.followUp(job.id, "別の続き")
    #expect(store.turns.isEmpty && store.jobs.count == 2)
    #expect(store.error?.contains("利用を許可したアカウント") == true)
  }

  @Test func recoveryKeepsExistingWorktreeAndUpdatesMissingAuthorizedCheckout() throws {
    let fixture = try Fixture()
    defer { fixture.tearDown() }
    let exists = try fixture.job()
    let missing = try fixture.job()
    #expect(Workspace.cleanup(job: missing, home: fixture.home, remove: true) == .removed)
    for index in fixture.store.library.jobs.indices {
      fixture.store.library.jobs[index].cleanupStartedAt = fixture.now
    }
    fixture.store.save()
    let restored = Store(home: fixture.home)
    restored.navigate(.conversation, botID: exists.botID)
    let existing = try #require(restored.jobs.first { $0.id == exists.id })
    let collected = try #require(restored.jobs.first { $0.id == missing.id })
    #expect(existing.cleanedAt == nil && existing.cleanupStartedAt == nil)
    #expect(fixture.exists(existing))
    #expect(
      collected.cleanedAt == fixture.now && collected.path == nil
        && collected.cleanupStartedAt == nil)
    #expect(
      try Library.load(fixture.home).jobs.first { $0.id == missing.id }?.cleanedAt == fixture.now)
  }

  private func waitForCleanup(_ store: Store) async throws {
    try await waitUntil { store.worktreeCleanupActivity == nil }
  }

  private func waitUntil(_ predicate: () -> Bool) async throws {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: .seconds(15))
    while !predicate() && clock.now < deadline {
      try await Task.sleep(for: .milliseconds(10))
    }
    try #require(predicate())
  }

  private struct Fixture {
    let folder: URL
    let home: URL
    let repo: URL
    let store: Store
    let now = Date(timeIntervalSinceReferenceDate: 800_000_000)

    @MainActor init() throws {
      folder = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
        .appendingPathComponent("Manta-Cleanup-Scheduler-" + UUID().uuidString)
      home = folder.appendingPathComponent("manta")
      repo = folder.appendingPathComponent("source")
      store = Store(home: home, executable: { _ in nil })
      let account = Account(provider: .codex, name: "fixture")
      store.addAccount(account)
      store.addBot("架空", accountID: account.id)
      try FileManager.default.createDirectory(at: repo, withIntermediateDirectories: true)
      try git(["init", "-b", "main"])
      try ".env\n".write(
        to: repo.appendingPathComponent(".gitignore"), atomically: true, encoding: .utf8)
      try git(["add", ".gitignore"])
      try git(["commit", "-m", "Fixture"])
      var bot = try #require(store.bot)
      let project = Project(folder: repo)
      bot.projectIDs = [project.id]
      try #require(store.saveBot(bot, adding: [project]))
    }

    @MainActor func job(age: Double = 8, status: String = "完了", queued: [String] = []) throws -> Job
    {
      let bot = try #require(store.bot)
      var job = Job(
        botID: bot.id, project: Project(folder: repo), choice: bot.main, prompt: "調査して",
        status: status, finishedAt: now.addingTimeInterval(-age * 86_400), log: "調査結果",
        queued: queued, session: "previous-session")
      job.path = try Workspace.prepare(job: job, home: home).path
      store.library.jobs.append(job)
      store.save()
      return job
    }

    @MainActor func ordinaryJob() -> Job {
      let job = Job(
        botID: store.selected, project: Project(folder: folder),
        choice: Choice(), prompt: "通常フォルダ", status: "完了",
        finishedAt: now.addingTimeInterval(-10 * 86_400),
        path: folder.path)
      store.library.jobs.append(job)
      return job
    }

    func exists(_ job: Job) -> Bool {
      job.path.map(FileManager.default.fileExists(atPath:)) ?? false
    }

    func tearDown() { try? FileManager.default.removeItem(at: folder) }

    private func git(_ arguments: [String]) throws {
      let process = Process()
      process.executableURL = URL(fileURLWithPath: "/usr/bin/git")
      process.arguments =
        [
          "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
          "-c", "user.name=Manta", "-c", "user.email=fixture@localhost",
        ] + arguments
      process.environment = [
        "PATH": "/usr/bin:/bin", "LC_ALL": "C", "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_CONFIG_NOSYSTEM": "1",
      ]
      process.currentDirectoryURL = repo
      let output = Pipe()
      process.standardOutput = output
      process.standardError = output
      try process.run()
      let data = output.fileHandleForReading.readDataToEndOfFile()
      process.waitUntilExit()
      guard process.terminationStatus == 0 else {
        throw WorkspaceError(String(decoding: data, as: UTF8.self))
      }
    }
  }
}
