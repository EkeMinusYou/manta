import Foundation
import Testing

@testable import Manta

@MainActor
struct WorkerProgressTests {
  @Test func recentToolActivityShowsOnlyReportedStates() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let job = Job(botID: "bot", project: Project(path: "/project"), choice: Choice(), prompt: "確認")
    let turn = Turn(botID: job.botID, jobID: job.id, scheduled: nil)
    store.library.jobs = [job]
    store.turns[job.id] = turn

    store.receive(.tool("開始  Check login form"), key: job.id, nonce: turn.nonce)
    store.receive(.tool("開始  Run tests"), key: job.id, nonce: turn.nonce)
    store.receive(.tool("completed  Check login form"), key: job.id, nonce: turn.nonce)
    store.receive(.text("completed  Run tests\n"), key: job.id, nonce: turn.nonce)
    store.receive(.tool("completed  Unrelated"), key: job.id, nonce: "stale-turn")
    #expect(store.turns[job.id]?.steps == [
      ToolStep(title: "Check login form", state: .completed),
      ToolStep(title: "Run tests", state: .started),
    ])
    store.receive(.tool("failed  Run tests"), key: job.id, nonce: turn.nonce)
    store.receive(.tool("Edit  LoginForm.tsx"), key: job.id, nonce: turn.nonce)
    store.receive(.tool("開始  Review results"), key: job.id, nonce: turn.nonce)
    #expect(store.turns[job.id]?.steps == [
      ToolStep(title: "Run tests", state: .failed),
      ToolStep(title: "Edit  LoginForm.tsx", state: .activity),
      ToolStep(title: "Review results", state: .started),
    ])
    #expect(store.library.jobs.first?.log.contains("completed  Check login form") == true)
    #expect(store.library.jobs.first?.log.contains("failed  Run tests") == true)
  }

  @Test func jobsSavedWithoutAnOriginMessageStillLoad() throws {
    let legacy = #"""
      {"id":"legacy","botID":"bot","project":{"path":"/project"},"choice":{"accountID":"","model":"","mode":""},
      "prompt":"確認","status":"完了","log":"","queued":[]}
      """#
    let job = try JSONDecoder().decode(Job.self, from: Data(legacy.utf8))
    #expect(job.originMessageID == nil)
    #expect(job.status == "完了")
  }
}
