import Foundation
import Testing

@testable import Manta

@Suite
struct TimelineIndexTests {
    private func withHistory(_ exercise: (History) throws -> Void) throws {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("manta-timeline-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: folder) }
        try exercise(History(folder: folder))
    }

    @Test
    func outlinePagesPastTheRecentWindowWithTiedTimestamps() throws {
        try withHistory { history in
            let date = Date(timeIntervalSince1970: 1_765_840_000)
            let requests = (0..<145).map {
                Message(id: "request-\($0)", date: date, role: "user", text: "依頼 \($0)")
            }
            try history.transaction {
                for request in requests {
                    try history.append(request)
                    try history.append(Message(date: date, role: "assistant", text: "回答 \(request.text)"))
                }
            }

            let first = try history.outline()
            let next = try history.outline(before: first.last?.id)
            let last = try history.outline(before: next.last?.id)
            let all = first + next + last
            #expect(first.count == 60)
            #expect(next.count == 60)
            #expect(last.count == 25)
            #expect(all.map(\.id) == requests.reversed().map(\.id))
            #expect(all.map(\.response) == requests.reversed().map { "回答 \($0.text)" })
            #expect(try history.outline(before: last.last?.id).isEmpty)
            #expect(try history.outline(before: "missing").isEmpty)
            let newest = try history.search("回答")
            let remaining = try history.search("回答", before: newest.last?.id, limit: 110)
            #expect(newest.count == 40)
            #expect((newest + remaining).map(\.text) == requests.reversed().map { "回答 \($0.text)" })
            #expect(try history.search("回答", before: "missing").isEmpty)
        }
    }

    @Test
    func outlineSkipsInternalAndSystemRowsAndStopsAtTheNextUser() throws {
        try withHistory { history in
            let date = Date(timeIntervalSince1970: 1_765_840_000)
            let older = Message(id: "older", date: date, role: "user", text: "応答なし")
            let request = Message(id: "request", date: date, role: "user", text: String(repeating: "調", count: 65_536))
            let hidden = Message(id: "hidden", date: date, role: "user", text: "記憶整理")
            let hiddenResponse = Message(date: date, role: "assistant", text: "内部の下書き")
            let response = Message(date: date, role: "assistant", text: String(repeating: "答", count: 65_536))
            try history.append(older)
            try history.append(request)
            try history.insertLegacy(hidden, isInternal: true)
            try history.insertLegacy(hiddenResponse, isInternal: true)
            try history.append(Message(date: date, role: "system", text: "作業中"))
            try history.append(response)
            try history.append(Message(date: date, role: "assistant", text: "二番目の回答"))

            let entries = try history.outline()
            #expect(entries.map(\.id) == [request.id, older.id])
            #expect(entries.first?.request == String(request.text.prefix(220)))
            #expect(entries.first?.response == String(response.text.prefix(220)))
            #expect(entries.last?.response == nil)
            #expect(try history.outline(before: hidden.id).isEmpty)
            #expect(try history.through(request.id).contains(request))
            #expect(try history.through(request.id).contains(response))
        }
    }

    @Test
    func outlineDatesUseLocalMidnightAndIncludeRepliesFromTheFollowingDay() throws {
        try withHistory { history in
            let calendar = Calendar.current
            let day = calendar.startOfDay(for: Date(timeIntervalSince1970: 1_765_840_000))
            let tomorrow = try #require(calendar.date(byAdding: .day, value: 1, to: day))
            let yesterday = try #require(calendar.date(byAdding: .day, value: -1, to: day))
            let older = Message(id: "yesterday", date: day.addingTimeInterval(-0.001), role: "user", text: "昨日")
            let first = Message(id: "first", date: day, role: "user", text: "今日")
            let second = Message(id: "second", date: tomorrow.addingTimeInterval(-0.001), role: "user", text: "今日の終わり")
            let answer = Message(date: tomorrow, role: "assistant", text: "翌日の回答")
            let later = Message(id: "later", date: tomorrow.addingTimeInterval(60), role: "user", text: "翌日")
            for message in [later, second, older, first, answer] {
                try history.append(message)
            }
            let internalOnlyDay = try #require(calendar.date(byAdding: .day, value: 2, to: tomorrow))
            try history.insertLegacy(
                Message(date: internalOnlyDay, role: "user", text: "記憶整理"), isInternal: true
            )
            #expect(try history.outlineDays() == [tomorrow, day, yesterday])
            #expect(try history.outline(day: internalOnlyDay).isEmpty)
            #expect(try history.outline(day: day.addingTimeInterval(3600)).map(\.id) == [second.id, first.id])
            #expect(try history.outline(before: second.id, day: day).map(\.id) == [first.id])
            #expect(try history.outline(day: day, limit: 1).first?.response == answer.text)
            #expect(try history.outline(day: yesterday).map(\.id) == [older.id])
        }
    }

    @Test
    func contextPagesAroundOldMessagesInChronologicalOrder() throws {
        try withHistory { history in
            let date = Date(timeIntervalSince1970: 1_765_840_000)
            let all = (0..<190).map {
                Message(id: "id-\($0)", date: date, role: "assistant", text: "発言 \($0)")
            }
            let hidden = Message(id: "hidden", date: date, role: "user", text: "内部")
            try history.transaction {
                for (index, message) in all.enumerated() {
                    if index == 45 { try history.insertLegacy(hidden, isInternal: true) }
                    try history.append(message)
                }
            }
            let past = all[45].id
            #expect(try history.surrounding(past) == Array(all[21...69]))
            #expect(try history.messages(before: all[21].id, limit: 15) == Array(all[6...20]))
            #expect(try history.messages(after: all[69].id, limit: 15) == Array(all[70...84]))
            #expect(try history.surrounding(past, radius: 0) == [all[45]])
            #expect(try history.surrounding(past, radius: 80) == Array(all[0...125]))
            #expect(try history.surrounding(hidden.id).isEmpty)
            #expect(try history.messages(before: all[0].id, limit: 10).isEmpty)
            #expect(try history.messages(after: all[189].id, limit: 10).isEmpty)
            #expect(try history.messages(before: hidden.id, limit: 10).isEmpty)
            #expect(try history.messages(after: hidden.id, limit: 10).isEmpty)
            #expect(try history.messages(before: past, limit: -1).isEmpty)
            #expect(try history.messages(after: past, limit: 0).isEmpty)
            #expect(try history.through(past) == Array(all[41...49]))
            #expect(try history.recent(limit: 80) == Array(all[110...189]))
        }
    }

    @Test
    func interleavedWorkerRequestsNeverClaimAnotherRequestsAnswer() throws {
        try withHistory { history in
            let question = Message(role: "user", text: "週次報告はいつ？")
            let work = Message(role: "user", text: "別件の調査をお願い")
            let answer = Message(role: "assistant", text: "金曜日です。", requestID: question.id)
            let trigger = Message(role: "system", text: "予約実行")
            let scheduled = Message(role: "assistant", text: "自動化の結果", requestID: trigger.id)
            for item in [question, work, answer, trigger, scheduled] { try history.append(item) }
            let entries = try history.outline()
            #expect(entries.map(\.id) == [work.id, question.id])
            #expect(entries.first?.response == nil)
            #expect(entries.last?.response == answer.text)
            #expect(entries.last?.responseID == answer.id)
            #expect(try history.search("金曜日").first?.requestID == question.id)
            let unlinked = Message(role: "assistant", text: "無効", requestID: "missing")
            #expect(throws: HistoryError.self) { try history.append(unlinked) }
            #expect(try history.search("無効").isEmpty)
        }
    }

    @Test
    func workLinksUseBothTheRequestAndItsActualResponse() throws {
        let request = OutlineEntry(id: "question", date: .now, request: "検証", response: "了解", responseID: "answer")
        let finished = Job(botID: "a", project: Project(path: "/work"), choice: Choice(),
                           prompt: "Web", status: "完了", originMessageID: request.id)
        var running = finished
        running.id = "api"
        running.status = "実行中"
        running.originMessageID = request.responseID
        var unrelated = finished
        unrelated.id = "other"
        unrelated.originMessageID = nil
        let linked = request.linkedJobs([finished, unrelated, running], approvals: [])
        #expect(linked.map(\.id) == [running.id, finished.id])
        let proposal = Approval(botID: "a", detail: "確認", options: ["許可"], action: .worker(running))
        let pending = request.linkedJobs([finished, unrelated], approvals: [proposal])
        #expect(pending.map(\.status) == ["承認待ち", "完了"])
        let pendingOnly = OutlineEntry(id: "other", date: .now, request: "検証", response: nil, responseID: nil)
        #expect(pendingOnly.linkedJobs([unrelated, finished], approvals: [proposal]).isEmpty)
    }

    @Test
    func historyForADifferentBotHasItsOwnOutlineAndCursors() throws {
        try withHistory { history in
            let request = Message(id: "original", role: "user", text: "会話")
            try history.append(request)
            let other = try History(folder: history.folder.appendingPathComponent("other"))
            #expect(try history.outline().map(\.id) == [request.id])
            #expect(try other.outline().isEmpty)
            #expect(try other.outlineDays().isEmpty)
            #expect(try other.surrounding(request.id).isEmpty)
        }
    }
}
