import Foundation
import Testing
@testable import Manta

struct LayeredMemoryTests {
    private func fixture(_ run: (History) throws -> Void) throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        try run(History(folder: folder))
    }

    private func context(_ h: History, _ date: Date, visible: [String] = []) throws -> MemoryContext {
        var result = try MemoryContext(h.memorySnapshot(now: date))
        result.prepare(request: "週報", projects: [], now: date)
        result.visible = Set(visible)
        return result
    }

    @Test func decisionReasonAndExceptionAcrossSessions() throws {
        try fixture { h in
            let day = try History.memoryDate("2026-12-15")
            let from = try History.memoryDate("2026-12-21")
            let until = try History.memoryDate("2026-12-28")
            let monday = Message(date: day, role: "user", text: "週報は月曜")
            let why = Message(date: day + 5, role: "user", text: "定例会と重なるから")
            let friday = Message(date: day + 10, role: "user", text: "来週から金曜に変更")
            let once = Message(date: day + 15, role: "user", text: "来週だけ木曜で")
            for message in [monday, why, friday, once] { try h.append(message) }
            try h.learn([Directive(remember: "月曜", topic: "週報")], requestID: monday.id,
                        context: context(h, day), now: day)
            let change = Directive(remember: "金曜", replace: "月曜", topic: "週報",
                                   reason: why.id, starts: "2026-12-21")
            let before = try context(h, day + 10, visible: [why.id])
            try h.learn([change], requestID: friday.id, context: before, now: day + 10)
            try h.learn([change], requestID: friday.id, context: before, now: day + 11)
            let exception = Directive(remember: "木曜", replace: "月曜", starts: "2026-12-21", until: "2026-12-28")
            try h.learn([exception], requestID: once.id, context: context(h, day + 15), now: day + 15)
            #expect(try h.memorySnapshot(now: from - 1).text == "- 月曜\n")
            let reopened = try History(folder: h.folder)
            let active = try context(reopened, from)
            #expect(active.snapshot.text == "- 金曜\n")
            #expect(active.notes.contains("OVERRIDE") && active.notes.contains("木曜"))
            #expect(!active.notes.contains(why.text))
            #expect(active.snapshot.ledger.versions.count == 3)
            let current = try #require(active.snapshot.ledger.versions.filter { $0.published }.first)
            let detail = try reopened.recall(current.id, asOf: nil, context: active)
            #expect(detail.1.map(\.id) == [friday.id, why.id])
            #expect(detail.0.contains("reason [\(why.id)]"))
            let then = try reopened.recall(current.id, asOf: "2026-12-15", context: active)
            #expect(then.1.map(\.id) == [monday.id])
            let special = try reopened.recall(current.id, asOf: "2026-12-22", context: active)
            #expect(special.1.map(\.id) == [once.id])
            #expect(!special.0.contains(why.text))
            let later = try context(reopened, until)
            #expect(!later.notes.contains("木曜") && later.notes.contains("金曜"))
            var worker = active
            worker.prepare(request: "", projects: [], now: from, worker: true)
            #expect(worker.notes == "木曜")
            let other = try History(folder: h.folder.appendingPathComponent("other"))
            #expect(try other.recall(current.id, asOf: nil, context: context(other, from)).1.isEmpty)
        }
    }

    @Test func deletionStopsRelearningAndCascadesToPendingChanges() throws {
        try fixture { h in
            let today = Date()
            let m = Message(role: "user", text: "週報は月曜")
            try h.append(m)
            try h.learn([Directive(remember: m.text, topic: "報告日")], requestID: m.id, context: context(h, today))
            let followup = Message(role: "user", text: "変更する")
            try h.append(followup)
            try h.learn([Directive(remember: "週報は金曜", replace: m.text, starts: "2099-01-01")],
                        requestID: followup.id, context: context(h, Date()))
            let old = try context(h, Date())
            let late = Message(role: "user", text: "遅延応答")
            try h.append(late)
            try h.saveMemory("", expecting: old.snapshot.text)
            #expect(throws: HistoryError.self) {
                try h.learn([Directive(remember: "別の応答")], requestID: late.id, context: old)
            }
            let fresh = try History(folder: h.folder)
            _ = try fresh.tidy()
            let cleared = try context(fresh, Date())
            #expect(cleared.snapshot.ledger.versions.isEmpty)
            #expect(!cleared.permits(m) && !cleared.permits(followup))
            #expect(try fresh.search("月曜").first?.id == m.id)
            #expect(throws: MantaError.self) {
                try fresh.learn([Directive(remember: "週報は月曜日", topic: "報告日")],
                                requestID: late.id, context: cleared)
            }
            #expect(try fresh.memorySnapshot(now: History.memoryDate("2100-01-01")).text.isEmpty)
        }
    }

    @Test func invalidEvidenceAndSecretsRejectAnEntireBatch() throws {
        try fixture { h in
            let assistant = Message(role: "assistant", text: "提案")
            let request = Message(role: "user", text: "金曜にして")
            try h.append(assistant)
            try h.append(request)
            let frame = try context(h, Date(), visible: [assistant.id])
            for invalid in [Directive(remember: "秘密", reason: assistant.id), Directive(remember: "金曜", reason: "other"),
                            Directive(remember: "金曜", memoryScope: "/unassigned"),
                            Directive(remember: "token=invalid-test-secret"), Directive(remember: "月曜", starts: "2026-02-30")] {
                #expect(throws: MantaError.self) {
                    try h.learn([Directive(remember: "無効"), invalid], requestID: request.id, context: frame)
                }
            }
            #expect(try h.memory().isEmpty)
        }
    }

    @Test func oldUnreviewedInferenceDefaultsOnAndExplicitOptOutSurvives() throws {
        try fixture { h in
            let initial = try h.memorySnapshot()
            var old = initial.ledger
            old.infer = false
            let data = try JSONEncoder().encode(old)
            _ = try h.query("UPDATE memory_state SET payload = ? WHERE slot = 'current'",
                            [.text(String(decoding: data, as: UTF8.self))]) { _ in }
            #expect(try h.inferenceEnabled())
            let upgraded = try h.memorySnapshot()
            #expect(upgraded.ledger.infer)
            try h.adjustMemory(.infer(false), expecting: upgraded.ledger.generation)
            let reopened = try History(folder: h.folder)
            #expect(try !reopened.inferenceEnabled())
            #expect(try !reopened.memorySnapshot().ledger.infer)
        }
    }

    @Test func patternsRequireSeparateDecisionsAndCanBeRejected() throws {
        try fixture { h in
            let day = try History.memoryDate("2026-11-01")
            #expect(try context(h, day).snapshot.ledger.infer)
            for i in 0..<3 {
                let date = day + Double(i) * 86400
                let m = Message(date: date, role: "user", text: "依頼\(i)")
                try h.append(m)
                let items = (0..<3).map { Directive(remember: "選択\(i)-\($0)", topic: "項目\(i)-\($0)", pattern: "入力を省く") }
                try h.learn(items, requestID: m.id, context: context(h, date), now: date)
                if i < 2 { #expect(try context(h, date).snapshot.ledger.patterns(at: date).isEmpty) }
            }
            let snapshot = try h.memorySnapshot()
            let pattern = try #require(snapshot.ledger.patterns(at: Date()).first)
            #expect(!snapshot.text.contains(pattern.body))
            try h.adjustMemory(.reject(pattern.id), expecting: snapshot.ledger.generation)
            let after = try History(folder: h.folder).memorySnapshot()
            #expect(after.ledger.patterns(at: Date()).isEmpty)
            #expect(after.text == snapshot.text)
        }
    }

    @Test func recoverFileReplacementAfterSQLiteCommitFails() throws {
        try fixture { h in
            try h.saveMemory("- 旧版\n")
            _ = try h.query("""
                CREATE TRIGGER simulate_failure BEFORE INSERT ON memory_event
                BEGIN SELECT RAISE(ABORT, 'interrupted'); END
                """, []) { _ in }
            #expect(throws: HistoryError.self) { try h.saveMemory("- 新版\n") }
            _ = try h.query("DROP TRIGGER simulate_failure", []) { _ in }
            let restored = try History(folder: h.folder)
            let once = try restored.memorySnapshot()
            #expect(once.text == "- 新版\n")
            #expect(once.ledger.versions.map(\.body) == ["新版"])
            #expect(try restored.memorySnapshot().ledger.generation == once.ledger.generation)
            try restored.remember("旧版")
            #expect(try restored.memory() == once.text)
        }
    }

    @Test func manualReviewAndExternalChangesInvalidateOldEvidence() throws {
        try fixture { h in
            let first = Message(role: "user", text: "週報は金曜に")
            try h.append(first)
            try h.learn([Directive(remember: "金曜", topic: "週報")], requestID: first.id, context: context(h, Date()))
            let next = Message(role: "user", text: "週報は月曜だった？")
            try h.append(next)
            try h.learn([Directive(remember: "月曜", replace: "金曜", change: "dispute")],
                        requestID: next.id, context: context(h, Date()))
            let frame = try context(h, Date())
            #expect(frame.notes.contains("DISPUTED"))
            let id = try #require(frame.subjects.first)
            try h.adjustMemory(.confirm(id), expecting: frame.generation)
            #expect(throws: HistoryError.self) { try h.adjustMemory(.infer(true), expecting: frame.generation) }
            let one = Message(role: "user", text: "今日は変更")
            try h.append(one)
            try h.learn([Directive(remember: "木曜", replace: "金曜", until: "2099-01-01")],
                        requestID: one.id, context: context(h, Date()))
            let (_, _, sections, review) = try h.reviewNotes(mirror: true)
            let extra = try #require(sections.last?.version)
            #expect(extra.parent != nil)
            try h.adjustMemory(.revise(extra.id, "火曜"), expecting: review.generation)
            let updated = try context(h, Date())
            #expect(updated.notes.contains("火曜") && !updated.notes.contains("木曜"))
            try "- 手動で変更\n".write(to: h.folder.appendingPathComponent("MEMORY.md"), atomically: true, encoding: .utf8)
            let latest = try context(h, Date())
            #expect(!latest.notes.contains("火曜") && !latest.notes.contains("金曜"))
            #expect(try h.memorySources().isEmpty)
            #expect(try h.message(first.id)?.text == first.text)
        }
    }

    @Test func scopeCorrectionAndUnrelatedWorkers() throws {
        try fixture { h in
            let project = Project(path: "/projects/Manta")
            let other = Project(path: "/projects/Orca")
            let first = Message(role: "user", text: "Manta の週報は月曜日")
            try h.append(first)
            var source = try context(h, Date())
            source.prepare(request: first.text, projects: [project, other])
            try h.learn([Directive(remember: "週報は月曜", topic: "週報", memoryScope: project.path)],
                        requestID: first.id, context: source)
            var update = try context(h, Date())
            #expect(!update.notes.contains("月曜"))
            update.prepare(request: other.path, projects: [other], worker: true)
            #expect(!update.notes.contains("月曜"))
            let fix = Message(role: "user", text: "Manta の月曜は間違いで水曜")
            try h.append(fix)
            update.prepare(request: fix.text, projects: [project, other])
            try h.learn([Directive(remember: "週報は水曜", replace: "週報は月曜", memoryScope: project.path, change: "correct")],
                        requestID: fix.id, context: update)
            let after = try context(h, Date())
            #expect(after.snapshot.ledger.versions.map(\.body) == ["週報は水曜"])
            #expect(!after.permits(first))
        }
    }

    @MainActor
    @Test func recallThroughCLIUsesOriginalReasonAndCitesTheRightMessage() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let cli = root.appendingPathComponent("agent")
        try #"""
        #!/bin/bash
        set -eu
        read -r init
        echo '{"id":1,"result":{}}'
        read -r ready
        read -r session
        echo '{"id":2,"result":{"thread":{"id":"test"}}}'
        read -r prompt
        echo '{"id":3,"result":{"turn":{"id":"turn"}}}'
        prefix=$(printf '%s' "$prompt" | grep -o 'MANTA\[[A-Z0-9-]*\]' | head -1)
        case "$prompt" in
          *"reason [reason-id]"*"会議と重なる"*)
            printf '{"method":"item/agentMessage/delta","params":{"threadId":"test","itemId":"a","delta":"会議と重なるためです。\\n%s{\\"source\\":\\"reason-id\\"}"}}\n' "$prefix"
            ;;
          *"会議と重なる"*) exit 9 ;;
          *)
            version=$(printf '%s' "$prompt" | grep -Eo '[0-9A-F-]{36} current' | head -1 | cut -d' ' -f1)
            printf '{"method":"item/agentMessage/delta","params":{"threadId":"test","itemId":"a","delta":"%s{\\"recall\\":\\"%s\\"}"}}\n' "$prefix" "$version"
            ;;
        esac
        echo '{"method":"turn/completed","params":{"threadId":"test","turn":{"status":"completed"}}}'
        """#.write(to: cli, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: cli.path)
        let store = Store(home: root, executable: { _ in cli })
        let account = Account(provider: .codex, name: "work")
        store.addAccount(account)
        try #require(store.setChatChoice(account.chatDefault))
        let h = try store.history(store.selected)
        let reason = Message(id: "reason-id", role: "user", text: "月曜は会議と重なる")
        let decision = Message(role: "user", text: "週報は金曜")
        try h.append(reason)
        try h.append(decision)
        try h.learn([Directive(remember: "週報は金曜", topic: "週報", reason: reason.id)],
                    requestID: decision.id, context: context(h, Date(), visible: [reason.id]))
        for i in 1...20 { try h.append(Message(role: "user", text: "別の会話 \(i)")) }
        let reopened = Store(home: root, executable: { _ in cli })
        reopened.draft = "どうして週報を変更した？"
        reopened.send()
        try await FlowTests().wait { !reopened.busy }
        #expect(reopened.messages.last?.sourceID == reason.id)
        #expect(reopened.messages.last?.text == "会議と重なるためです。")
        #expect(try h.search("どうして週報").count == 1)
    }
}
