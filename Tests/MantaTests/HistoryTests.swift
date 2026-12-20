import CryptoKit
import Foundation
import SQLite3
import Testing
@testable import Manta

private func withFolder(_ body: (URL) throws -> Void) throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    try body(folder)
}

@Test
func historyPreservesJapaneseAndSourceLinksAcrossRestarts() throws {
    try withFolder { parent in
        let folder = parent.appendingPathComponent("work")
        let original = Message(id: "source", date: .init(timeIntervalSince1970: 1), role: "user", text: "報告を金曜日に変更")
        let answer = Message(id: "answer", date: .init(timeIntervalSince1970: 2), role: "assistant", text: "金曜に変更しました", sourceID: original.id)
        try History(folder: folder).append(original)
        try History(folder: folder).append(answer)
        let reopened = try History(folder: folder)
        #expect(try reopened.recent(limit: 1) == [answer])
        #expect(try reopened.search("金曜") == [answer, original])
        #expect(try reopened.through(answer.sourceID!) == [original, answer])
        #expect(try History(folder: parent.appendingPathComponent("other")).search("金曜").isEmpty)
    }
}

@Test
func legacyHistoryImportsChronologicallyAndLeavesOriginalsIntact() throws {
    try withFolder { folder in
        let main = folder.appendingPathComponent("conversation.jsonl")
        let archive = folder.appendingPathComponent("conversation-archive-1.jsonl")
        let threads = folder.appendingPathComponent("threads")
        try FileManager.default.createDirectory(at: threads, withIntermediateDirectories: false)
        let homeLine = #"{"at":"2026-12-19T01:00:00.001Z","role":"user","text":"ホーム"}"#
        let sideLine = #"{"at":"2026-12-18T01:00:00Z","role":"assistant","text":"サイド"}"#
        let toolLine = #"{"at":"2026-12-18T01:00:00Z","role":"tool","text":"tool output"}"#
        try homeLine.write(to: main, atomically: true, encoding: .utf8)
        try homeLine.write(to: archive, atomically: true, encoding: .utf8)
        try [sideLine, toolLine, "{"].joined(separator: "\n").write(
            to: threads.appendingPathComponent("chat-1.jsonl"), atomically: true, encoding: .utf8
        )
        let first = try History(folder: folder).recent(limit: 10)
        #expect(first.map(\.text) == ["サイド", "ホーム"])
        #expect(try History(folder: folder).recent(limit: 10) == first)

        let newLine = #"{"at":"2026-12-20T01:00:00Z","role":"assistant","text":"新しい返信"}"#
        let expanded = [homeLine, newLine].joined(separator: "\n")
        try expanded.write(to: main, atomically: true, encoding: .utf8)
        #expect(try History(folder: folder).recent(limit: 10).map(\.text) == ["サイド", "ホーム", "新しい返信"])
        #expect(try String(contentsOf: main, encoding: .utf8) == expanded)
    }
}

private struct LegacyFixture: Encodable {
    let at: String
    let role: String
    let text: String

    var message: Message {
        let value = "\(at)\n\(role)\n\(text)"
        return Message(
            id: "legacy-" + SHA256.hash(data: Data(value.utf8)).hexString,
            date: ISO8601DateFormatter().date(from: at)!, role: role, text: text
        )
    }
}

@discardableResult
private func writeLegacy(_ entries: [LegacyFixture], to url: URL) throws -> Data {
    let lines = try entries.map { String(decoding: try JSONEncoder().encode($0), as: UTF8.self) }
    let data = Data(lines.joined(separator: "\n").utf8)
    try data.write(to: url)
    return data
}

@Test
func tidyThreadsStayOutOfConversationAndSearchWhileOrdinaryThreadsRemainVisible() throws {
    try withFolder { folder in
        let threads = folder.appendingPathComponent("threads")
        try FileManager.default.createDirectory(at: threads, withIntermediateDirectories: false)
        let first = LegacyFixture(at: "2026-12-21T02:59:00Z", role: "user", text: "次の報告の相談")
        let prompt = LegacyFixture(at: "2026-12-21T03:00:00Z", role: "user", text: "Tidy-up: tidy your memory\n内部の依頼")
        let draft = LegacyFixture(at: "2026-12-21T03:00:08Z", role: "assistant", text: "BEGIN MEMORY.md\n内部の下書き\nEND MEMORY.md")
        let quoted = LegacyFixture(at: "2026-12-21T03:00:09Z", role: "user", text: draft.text)
        let similar = LegacyFixture(at: "2026-12-21T03:00:10Z", role: "assistant", text: "続きを確認しました。")
        let tidy = threads.appendingPathComponent("tidy-20261221030000-0a1b2c3d.jsonl")
        try writeLegacy([first, quoted], to: folder.appendingPathComponent("conversation.jsonl"))
        let original = try writeLegacy([prompt, draft], to: tidy)
        try writeLegacy([similar], to: threads.appendingPathComponent("tidy-20261221030000-userchat.jsonl"))
        let history = try History(folder: folder)
        #expect(try history.recent(limit: 10) == [first.message, quoted.message, similar.message])
        #expect(try history.recent(limit: 2) == [quoted.message, similar.message])
        #expect(try history.search("内部") == [quoted.message])
        #expect(try history.through(draft.message.id).isEmpty)
        #expect(try history.through(quoted.message.id) == [first.message, quoted.message, similar.message])
        try history.setMemorySource(prompt.message.id, for: "invalid-source")
        #expect(try history.memorySources().isEmpty)
        #expect(try Data(contentsOf: tidy) == original)
        #expect(try storedText(draft.message.id, folder: folder) == draft.text)
    }
}

@Test
func installedHistoriesReclassifyImportedTidyThreadsAndKeepOrdinaryCopies() throws {
    try withFolder { folder in
        let threads = folder.appendingPathComponent("threads")
        try FileManager.default.createDirectory(at: threads, withIntermediateDirectories: false)
        let hidden = LegacyFixture(at: "2026-12-21T03:00:00Z", role: "user", text: "内部の依頼")
        let duplicate = LegacyFixture(at: "2026-12-21T03:00:01Z", role: "assistant", text: "通常の履歴にも残る発言")
        let unknown = LegacyFixture(at: "2026-12-21T03:00:02Z", role: "assistant", text: "BEGIN MEMORY.md\n引用元不明\nEND MEMORY.md")
        let tidy = threads.appendingPathComponent("tidy-20261221030000-0a1b2c3d.jsonl")
        let ordinary = folder.appendingPathComponent("conversation.jsonl")
        do {
            let existing = try History(folder: folder)
            try existing.append(hidden.message)
            try existing.append(duplicate.message)
            try existing.append(unknown.message)
            try existing.setMemorySource(hidden.message.id, for: "earlier-source")
            try writeLegacy([hidden, duplicate], to: tidy)
            try writeLegacy([duplicate], to: ordinary)
            for (key, url) in [("threads/" + tidy.lastPathComponent, tidy), (ordinary.lastPathComponent, ordinary)] {
                let info = try url.resourceValues(forKeys: [
                    .fileSizeKey, .contentModificationDateKey, .fileResourceIdentifierKey
                ])
                let stamp = "\(info.fileSize ?? -1)/\(info.contentModificationDate?.timeIntervalSince1970 ?? 0)/\(String(describing: info.fileResourceIdentifier))"
                try existing.setLegacyStamp(key, stamp)
            }
            #expect(try existing.recent(limit: 10) == [hidden.message, duplicate.message, unknown.message])
            #expect(try existing.memorySources()["earlier-source"]?.id == hidden.message.id)
        }
        let expected = [duplicate.message, unknown.message]
        let reopened = try History(folder: folder)
        #expect(try reopened.recent(limit: 10) == expected)
        #expect(try reopened.memorySources()["earlier-source"] == nil)
        try FileManager.default.removeItem(at: ordinary)
        try FileManager.default.removeItem(at: tidy)
        #expect(try History(folder: folder).recent(limit: 10) == expected)
        #expect(try storedText(hidden.message.id, folder: folder) == hidden.text)
        try writeLegacy([hidden], to: ordinary)
        #expect(try History(folder: folder).recent(limit: 10) == [hidden.message] + expected)
    }
}

private func storedText(_ id: String, folder: URL) throws -> String {
    var connection: OpaquePointer?
    let path = folder.appendingPathComponent("manta-history.sqlite3")
    let opened = sqlite3_open_v2(path.path, &connection, SQLITE_OPEN_READONLY, nil)
    defer { sqlite3_close(connection) }
    try #require(opened == SQLITE_OK)
    var statement: OpaquePointer?
    try #require(sqlite3_prepare_v2(connection, "SELECT text FROM message WHERE id = ?", -1, &statement, nil) == SQLITE_OK)
    defer { sqlite3_finalize(statement) }
    try #require(sqlite3_bind_text(statement, 1, id, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self)) == SQLITE_OK)
    try #require(sqlite3_step(statement) == SQLITE_ROW)
    let bytes = try #require(sqlite3_column_text(statement, 0))
    return String(cString: bytes)
}

@Test
func memoryDedupAndUpdatesPreserveOwnerDecisions() throws {
    try withFolder { folder in
        let history = try History(folder: folder)
        let original = "# メモ\n\n- 2026-12-17: 報告日は月曜 · from: chat\n- 報告日は月曜。\n"
        try history.saveSoul("相談相手")
        try history.append(Message(role: "user", text: "月曜を金曜に変える。"))
        try history.saveMemory(original)
        #expect(try history.tidy().contains("1 件"))
        #expect(try history.memory().contains("2026-12-17"))
        try history.saveMemory("- 報告日は金曜\n")
        let reopened = try History(folder: folder)
        try reopened.remember("- 報告日は月曜。\n- 進行状況も報告する。")
        #expect(try reopened.memory() == "- 報告日は金曜\n- 進行状況も報告する。\n")
        #expect(try reopened.updateMemory(replacing: "報告日は月曜", with: "報告日は火曜") == false)
        #expect(try reopened.updateMemory(replacing: "報告日は金曜", with: "報告日は土曜"))
        try reopened.remember("報告日は金曜")
        #expect(try reopened.memory() == "- 報告日は土曜\n- 進行状況も報告する。\n")
        #expect(try reopened.soul() == "相談相手")
        #expect(try reopened.search("金曜").count == 1)
    }
}

@Test
func staleMemoryEditorCannotOverwriteNewEntries() throws {
    try withFolder { folder in
        let history = try History(folder: folder)
        let baseline = try history.memory()
        try history.remember("新しい記憶")
        #expect(throws: HistoryError.self) {
            try history.saveMemory("編集内容", expecting: baseline)
        }
        #expect(try history.memory() == "- 新しい記憶\n")
    }
}

@Test
func memorySourcesFollowUpdatesAcrossRestartsButNeverManualRewrites() throws {
    try withFolder { folder in
        let first = Message(date: Date(timeIntervalSince1970: 1), role: "user", text: "週次報告を月曜にお願い")
        let second = Message(date: Date(timeIntervalSince1970: 2), role: "user", text: "集計が木曜なので、金曜にして")
        let history = try History(folder: folder)
        try history.append(first)
        try history.append(second)
        try history.remember("報告は月曜", source: first.id)
        try history.remember("報告は月曜", source: second.id)
        #expect(try history.memorySections(history.memory()).first?.source?.id == first.id)
        try history.updateMemory(replacing: "報告は月曜", with: "報告は金曜", source: second.id)
        let reopened = try History(folder: folder)
        let source = try #require(reopened.memorySections(reopened.memory()).first?.source)
        #expect(try reopened.through(source.id).last == second)
        try reopened.saveMemory("- 報告は土曜")
        #expect(try reopened.memorySections(reopened.memory()).first?.source == nil)
        try reopened.saveMemory("- 報告は金曜")
        #expect(try reopened.memorySections(reopened.memory()).first?.source == nil)
        #expect(try reopened.search("木曜").first == second)
        try reopened.saveSoul("変更後")
        #expect(throws: HistoryError.self) { try reopened.saveSoul("古い編集", expecting: "") }
        #expect(try reopened.soul() == "変更後")
    }
}

@Test
func memoryItemEditsPreserveMixedLineEndingsAndOtherContent() throws {
    try withFolder { folder in
        let history = try History(folder: folder)
        let original = "# 記憶\r\n\r\n- 最初の項目\r\n* 次の項目\n\n説明文\n続き\r\n\r\n+ 最後の項目"
        let sections = try history.memorySections(original)
        #expect(sections.compactMap(\.itemText) == ["最初の項目", "次の項目", "最後の項目"])
        let item = try #require(sections.first { $0.itemText == "次の項目" })
        #expect(try MemoryChange.replace(item, "　金曜に変更 ").applied(to: original)
            == "# 記憶\r\n\r\n- 最初の項目\r\n* 金曜に変更\n\n説明文\n続き\r\n\r\n+ 最後の項目")
        let last = try #require(sections.last)
        #expect(try MemoryChange.remove(last).applied(to: original)
            == "# 記憶\r\n\r\n- 最初の項目\r\n* 次の項目\n\n説明文\n続き\r\n")
        #expect(try MemoryChange.append("　午前中に集計 ").applied(to: original)
            == original + "\r\n- 午前中に集計")
        #expect(try MemoryChange.append("午前中に集計").applied(to: "既存のメモ\r\n")
            == "既存のメモ\r\n- 午前中に集計\r\n")
    }
}

@Test
func memoryItemEditsLeaveComplexMarkdownInTheFullEditor() throws {
    try withFolder { folder in
        let history = try History(folder: folder)
        let complex = "# 見出し\n\n説明文\n次の行\n\n````markdown\n```\n- コード内の項目\n````\n\n- 複数行の項目\n  補足\n\n- 字下げのない項目\n補足\n\n- 空行を挟む項目\n\n  補足"
        let original = complex + "\n\n- 単独の項目\n"
        let sections = try history.memorySections(original)
        #expect(sections.map(\.text) == [complex, "- 単独の項目"])
        #expect(sections.compactMap(\.itemText) == ["単独の項目"])
        let item = try #require(sections.last)
        #expect(throws: HistoryError.self) {
            try MemoryChange.remove(item).applied(to: original.replacingOccurrences(of: "単独の項目", with: "別の記憶"))
        }
        #expect(throws: HistoryError.self) {
            try MemoryChange.remove(item).applied(to: original + "  追記された補足")
        }
        #expect(throws: (any Error).self) {
            try MemoryChange.append(" \r\n ").applied(to: original)
        }
        #expect(throws: (any Error).self) {
            try MemoryChange.replace(item, "行1\u{2028}行2").applied(to: original)
        }
        #expect(throws: (any Error).self) {
            try MemoryChange.append("新しい記憶").applied(to: "````markdown\n```\n- コード内")
        }
    }
}

@Test
func memoryItemSaveRetainsOtherSourcesAndRespectsOwnerDeletions() throws {
    try withFolder { folder in
        let history = try History(folder: folder)
        let first = Message(id: "first", date: Date(timeIntervalSince1970: 1), role: "user", text: "週次報告を月曜に")
        let second = Message(id: "second", date: Date(timeIntervalSince1970: 2), role: "user", text: "差分を先に書く")
        try history.append(first)
        try history.append(second)
        try history.remember(first.text, source: first.id)
        try history.remember(second.text, source: second.id)
        let baseline = try history.memory()
        let code = "````markdown\n```\n" + first.text + "\n````"
        let formatted = try history.memorySections(code + "\n\n" + first.text)
        #expect(formatted.map(\.text) == [code, first.text])
        #expect(formatted.first?.source == nil)
        #expect(formatted.last?.source?.id == first.id)
        let sections = try history.memorySections(baseline)
        let target = try #require(sections.first { $0.itemText == first.text })
        let revised = try MemoryChange.replace(target, "週次報告を金曜に").applied(to: baseline)
        try history.saveMemory(revised, expecting: baseline)
        try history.remember(first.text)
        let reopened = try History(folder: folder)
        let current = try reopened.memorySections(reopened.memory())
        #expect(current.compactMap(\.itemText) == ["週次報告を金曜に", second.text])
        #expect(current.first?.source == nil)
        #expect(current.last?.source?.id == second.id)
        let toRemove = try #require(current.first)
        try reopened.saveMemory(try MemoryChange.remove(toRemove).applied(to: revised), expecting: revised)
        try reopened.remember("週次報告を金曜に")
        #expect(try reopened.memory() == "- 差分を先に書く\n")
        #expect(try reopened.search("月曜") == [first])
    }
}
