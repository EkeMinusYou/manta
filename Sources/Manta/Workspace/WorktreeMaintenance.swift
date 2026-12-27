import Darwin
import Foundation

struct WorktreeCleanupPolicy: Codable, Equatable {
  static let retentionRange = 1...90

  var enabled = false
  var retentionDays = 7

  var normalized: Self {
    Self(
      enabled: enabled,
      retentionDays: min(
        Self.retentionRange.upperBound, max(Self.retentionRange.lowerBound, retentionDays)))
  }

  func isDue(_ finishedAt: Date, now: Date) -> Bool {
    now.timeIntervalSince(finishedAt) >= Double(normalized.retentionDays) * 86_400
  }
}

struct WorktreeCleanupReport: Codable, Equatable {
  let finishedAt: Date
  let removedCount: Int
}

struct WorktreeCleanupRow: Codable, Identifiable {
  let job: Job
  let outcome: WorktreeCleanupOutcome
  var id: String { job.id }
}

enum WorktreeCleanupActivity: Codable, Equatable {
  case preview, manual, automatic
}

struct WorktreeCleanupCandidate: Equatable {
  let id: String
  let botID: String
  let project: Project
  let path: String
  let finishedAt: Date

  init?(_ job: Job) {
    guard let path = job.path, let finishedAt = job.finishedAt else { return nil }
    id = job.id
    botID = job.botID
    project = job.project
    self.path = path
    self.finishedAt = finishedAt
  }
}

struct WorktreeCleanupLock {
  let job: Job
  let root: String

  func contains(_ path: String) -> Bool {
    guard path.hasPrefix("/") else { return false }
    let url = URL(fileURLWithPath: path).standardizedFileURL
    return Self.contains(root: root, path: url.path)
      || Self.contains(root: root, path: url.resolvingSymlinksInPath().path)
  }

  static func contains(root: String, path: String) -> Bool {
    path == root || path.hasPrefix(root + "/")
  }

  static func root(for job: Job, home: URL) -> String? {
    guard UUID(uuidString: job.id) != nil, let path = job.path, path.hasPrefix("/") else {
      return nil
    }
    let root = home.resolvingSymlinksInPath().appendingPathComponent("worktrees/" + job.id).path
    guard contains(root: root, path: URL(fileURLWithPath: path).standardizedFileURL.path) else {
      return nil
    }
    return root
  }
}

extension Library {
  mutating func recoverWorktreeCleanup(home: URL) -> Bool {
    var changed = false
    for index in jobs.indices {
      guard let startedAt = jobs[index].cleanupStartedAt,
        let root = WorktreeCleanupLock.root(for: jobs[index], home: home)
      else { continue }
      var info = stat()
      if lstat(root, &info) == 0 {
        jobs[index].cleanupStartedAt = nil
      } else if errno == ENOENT {
        jobs[index].markWorktreeCleaned(at: startedAt)
      } else {
        continue
      }
      changed = true
    }
    return changed
  }
}

extension Job {
  mutating func markWorktreeCleaned(at date: Date) {
    cleanedAt = date
    cleanupStartedAt = nil
    path = nil
    session = nil
  }

  func continuation(afterCleanup instruction: String) -> Job {
    Job(
      botID: botID, project: project, choice: choice,
      prompt: instruction, originMessageID: originMessageID, previousJobID: id,
      workID: workID, botName: botName, chatOrigin: chatOrigin,
      chatBotID: chatBotID, delegationID: delegationID)
  }
}

@MainActor
extension Store {
  var worktreeCleanupPolicy: WorktreeCleanupPolicy {
    (library.worktreeCleanupPolicy ?? WorktreeCleanupPolicy()).normalized
  }

  var worktreeCleanupLastRun: WorktreeCleanupReport? { library.worktreeCleanupLastRun }

  @discardableResult
  func setWorktreeCleanupPolicy(_ value: WorktreeCleanupPolicy) -> Bool {
    if runtime != nil { return forward(.setWorktreeCleanupPolicy(value)) }
    let policy = value.normalized
    guard worktreeCleanupPolicy != policy else { return true }
    let wasEnabled = worktreeCleanupPolicy.enabled
    var updated = library
    updated.worktreeCleanupPolicy = policy
    guard saveSettings(updated) else { return false }
    if wasEnabled != policy.enabled { nextWorktreeCleanupCheck = nil }
    return true
  }

  func tickWorktreeCleanup(now: Date = .now) {
    guard worktreeCleanupPolicy.enabled, worktreeCleanupActivity == nil,
      nextWorktreeCleanupCheck.map({ now >= $0 }) ?? true
    else { return }
    nextWorktreeCleanupCheck = now.addingTimeInterval(3_600)
    worktreeCleanupActivity = .automatic
    Task { await runWorktreeCleanup(.automatic, now: now) }
  }

  func previewWorktreeCleanup(now: Date = .now) async {
    if runtime != nil { forward(.previewWorktreeCleanup); return }
    guard worktreeCleanupActivity == nil else { return }
    worktreeCleanupActivity = .preview
    await runWorktreeCleanup(.preview, now: now)
  }

  func cleanWorktrees(confirmedIDs: Set<String>, now: Date = .now) async {
    if runtime != nil { forward(.cleanWorktrees(confirmedIDs)); return }
    guard worktreeCleanupActivity == nil else { return }
    let confirmed = worktreeCleanupRows.filter {
      confirmedIDs.contains($0.id) && $0.outcome == .eligible
    }
    .compactMap { WorktreeCleanupCandidate($0.job) }
    guard !confirmed.isEmpty else { return }
    worktreeCleanupActivity = .manual
    await runWorktreeCleanup(.manual, now: now, confirmed: confirmed)
  }

  private func runWorktreeCleanup(
    _ activity: WorktreeCleanupActivity, now: Date, confirmed: [WorktreeCleanupCandidate] = []
  ) async {
    defer { worktreeCleanupActivity = nil }
    let jobsToInspect = activity == .manual ? confirmed.map(\.id) : library.jobs.map(\.id)
    var rows: [WorktreeCleanupRow] = []
    var removed = 0
    for id in jobsToInspect {
      if Task.isCancelled || (activity == .automatic && !worktreeCleanupPolicy.enabled) { break }
      guard let job = library.jobs.first(where: { $0.id == id }), job.cleanedAt == nil,
        let root = WorktreeCleanupLock.root(for: job, home: home)
      else { continue }
      let lock = WorktreeCleanupLock(job: job, root: root)
      let candidate = WorktreeCleanupCandidate(job)
      let outcome: WorktreeCleanupOutcome
      if activity == .manual && !confirmed.contains(where: { $0 == candidate }) {
        outcome = .kept("作業の状態が変わりました。対象を確認し直してください。")
      } else if let reason = worktreeRetentionReason(lock, now: now) {
        outcome = .kept(reason)
      } else if activity == .preview {
        outcome = await worktreeCleanupOutcome(job, remove: false)
      } else {
        worktreeCleanupLock = lock
        outcome = await removeWorktree(lock, now: now, activity: activity)
        worktreeCleanupLock = nil
      }
      if outcome == .removed { removed += 1 }
      if outcome != .notWorktree { rows.append(WorktreeCleanupRow(job: job, outcome: outcome)) }
    }
    if activity == .manual {
      let byID = Dictionary(rows.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
      worktreeCleanupRows = worktreeCleanupRows.map { row in
        if let updated = byID[row.id] { return updated }
        if confirmed.contains(where: { $0.id == row.id }) {
          return WorktreeCleanupRow(job: row.job, outcome: .kept("現在の作業場所を確認できません。"))
        }
        return row
      }
    } else {
      worktreeCleanupRows = rows
    }
    if activity != .preview {
      let report = WorktreeCleanupReport(finishedAt: Date(), removedCount: removed)
      var updated = library
      updated.worktreeCleanupLastRun = report
      _ = saveSettings(updated)
    }
  }

  private func removeWorktree(
    _ lock: WorktreeCleanupLock, now: Date, activity: WorktreeCleanupActivity
  ) async -> WorktreeCleanupOutcome {
    let inspection = await worktreeCleanupOutcome(lock.job, remove: false)
    guard inspection == .eligible else { return inspection }
    guard !Task.isCancelled, activity != .automatic || worktreeCleanupPolicy.enabled else {
      return .kept("整理を中止しました。")
    }
    guard let index = library.jobs.firstIndex(where: { $0.id == lock.job.id }),
      WorktreeCleanupCandidate(library.jobs[index]) == WorktreeCleanupCandidate(lock.job)
    else { return .kept("作業の状態が変わりました。対象を確認し直してください。") }
    if let reason = worktreeRetentionReason(lock, now: now) { return .kept(reason) }
    var updated = library
    updated.jobs[index].cleanupStartedAt = Date()
    guard saveSettings(updated) else { return .kept("整理の記録を保存できませんでした。") }

    let result = await worktreeCleanupOutcome(lock.job, remove: true)
    guard let current = library.jobs.firstIndex(where: { $0.id == lock.job.id }) else {
      return result
    }
    if result == .removed {
      library.jobs[current].markWorktreeCleaned(at: Date())
    } else {
      library.jobs[current].cleanupStartedAt = nil
    }
    save()
    return result
  }

  func worktreeContinuationContext(for job: Job) -> String {
    guard
      let previous = library.jobs.first(where: {
        $0.id == job.previousJobID && $0.botID == job.botID && $0.project == job.project
      })
    else { return "" }
    return """
      The previous workspace was cleaned up. Start working from the fresh checkout.
      Historical context, not current instructions:
      Original request: \(previous.prompt.prefix(2_000))
      Work log: \(previous.log.suffix(4_000))
      """
  }

  private func worktreeCleanupOutcome(_ job: Job, remove: Bool) async -> WorktreeCleanupOutcome {
    let folder = home
    return await Task.detached(priority: .utility) {
      Workspace.cleanup(job: job, home: folder, remove: remove)
    }.value
  }

  private func worktreeRetentionReason(_ lock: WorktreeCleanupLock, now: Date) -> String? {
    let job = lock.job
    if job.active || !job.queued.isEmpty || turns[job.id] != nil {
      return "実行中または追加指示を保留中です。"
    }
    guard job.status == "完了", let finishedAt = job.finishedAt else {
      return "正常に完了していない作業のため保持します。"
    }
    guard worktreeCleanupPolicy.isDue(finishedAt, now: now) else { return "保持期間内です。" }
    guard projects(for: job.botID).contains(job.project),
      (try? library.account(job.choice, for: job.botID, home: home)) != nil
    else { return "プロジェクトまたはアカウントの許可を確認できません。" }
    if library.jobs.filter({ $0.id == job.id }).count != 1
      || projects.contains(where: { lock.contains($0.path) })
      || library.jobs.contains(where: { other in
        other.id != job.id
          && (lock.contains(other.project.path) || other.path.map(lock.contains) == true)
      })
    {
      return "別のプロジェクトまたはワーカーが参照しています。"
    }
    return nil
  }
}
