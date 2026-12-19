import Foundation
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
