import CryptoKit
import Foundation

struct MemorySource: Equatable {
    let id: String
    let date: Date
}

struct MemorySection: Identifiable {
    let id: Int
    let text: String
    let source: MemorySource?
    let itemText: String?
    var version: MemoryVersion?
    var supplemental: Bool { version?.published == false }
}

enum MemoryChange {
    case append(String)
    case replace(MemorySection, String)
    case remove(MemorySection)

    func applied(to baseline: String) throws -> String {
        let document = MemoryDocument(baseline)
        func target(_ section: MemorySection) throws -> Substring {
            guard let body = section.itemText, document.items[section.id] == body,
                  document.lines[section.id] == section.text else { throw HistoryError.memoryChanged }
            return document.lines[section.id]
        }

        switch self {
        case .append(let text):
            let body = try Self.body(text)
            guard !document.hasOpenFence else {
                throw MantaError("閉じていないコードブロックがあります。長期記憶の全文を編集してください。")
            }
            let newline = baseline.last(where: MemoryDocument.isLineEnding).map(String.init) ?? "\n"
            if baseline.isEmpty || baseline.hasSuffix(newline) {
                return baseline + "- " + body + newline
            }
            return baseline + newline + "- " + body
        case .replace(let section, let text):
            let line = try target(section)
            let body = try Self.body(text)
            if body == section.itemText { return baseline }
            var updated = baseline
            updated.replaceSubrange(line.startIndex..<line.endIndex, with: String(line.prefix(2)) + body)
            return updated
        case .remove(let section):
            let line = try target(section)
            var start = line.startIndex
            var end = line.endIndex
            if end < baseline.endIndex {
                end = baseline.index(after: end)
            } else if start > baseline.startIndex {
                start = baseline.index(before: start)
            }
            var updated = baseline
            updated.removeSubrange(start..<end)
            return updated
        }
    }

    private static func body(_ text: String) throws -> String {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty, !body.contains(where: \.isNewline) else {
            throw MantaError("1行で記憶を入力してください。複数行は長期記憶の全文を編集できます。")
        }
        return body
    }
}

struct MemoryDocument {
    let lines: [Substring]
    let items: [Int: String]
    let isolatedParagraphs: IndexSet
    let hasOpenFence: Bool

    init(_ text: String) {
        let lines = text.split(omittingEmptySubsequences: false, whereSeparator: Self.isLineEnding)
        var items: [Int: String] = [:]
        var isolatedParagraphs = IndexSet()
        var fence: (marker: Character, count: Int)?
        for (index, line) in lines.enumerated() {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if let opened = fence {
                let marks = trimmed.prefix { $0 == opened.marker }
                if marks.count >= opened.count, marks.count == trimmed.count { fence = nil }
                continue
            }
            if let marker = trimmed.first, marker == "`" || marker == "~" {
                let count = trimmed.prefix { $0 == marker }.count
                if count >= 3 {
                    fence = (marker, count)
                    continue
                }
            }
            guard !trimmed.isEmpty, !line.contains(where: \.isNewline) else { continue }
            if Self.isBullet(line) {
                guard !Self.hasContinuation(after: index, in: lines) else { continue }
                let body = line.dropFirst(2).trimmingCharacters(in: .whitespaces)
                if body.contains(where: { !$0.isWhitespace && !"*-_".contains($0) }) {
                    items[index] = body
                }
            } else if line == trimmed,
                      index == 0 || lines[index - 1].allSatisfy(\.isWhitespace),
                      index + 1 == lines.count || lines[index + 1].allSatisfy(\.isWhitespace) {
                isolatedParagraphs.insert(index)
            }
        }
        self.lines = lines
        self.items = items
        self.isolatedParagraphs = isolatedParagraphs
        hasOpenFence = fence != nil
    }

    static func isLineEnding(_ character: Character) -> Bool {
        character == "\n" || character == "\r\n"
    }

    static func isBullet(_ line: Substring) -> Bool {
        line.hasPrefix("- ") || line.hasPrefix("* ") || line.hasPrefix("+ ")
    }

    private static func hasContinuation(after index: Int, in lines: [Substring]) -> Bool {
        let following = lines.dropFirst(index + 1)
        guard let next = following.first(where: { !$0.allSatisfy(\.isWhitespace) }) else { return false }
        if next.first?.isWhitespace == true { return true }
        if following.first?.allSatisfy(\.isWhitespace) == true { return false }
        return !isBullet(next)
    }
}

extension History {
    static let memoryLock = NSLock()

    func soul() throws -> String { try readText("SOUL.md") }
    func memory() throws -> String { try memorySnapshot().text }

    func saveSoul(_ value: String, expecting baseline: String? = nil) throws {
        if let baseline, try soul() != baseline { throw HistoryError.memoryChanged }
        try writeText(value, to: "SOUL.md")
    }

    func memorySections(_ value: String) throws -> [MemorySection] {
        let sources = try memorySources()
        let document = MemoryDocument(value)
        var sections = [MemorySection]()
        var start = 0
        func add(_ end: Int, source: MemorySource? = nil, itemText: String? = nil) {
            let text = document.lines[start..<end].joined(separator: "\n").trimmingCharacters(in: .newlines)
            if !text.isEmpty { sections.append(MemorySection(id: start, text: text, source: source, itemText: itemText)) }
            start = end
        }
        for index in IndexSet(document.items.keys).union(document.isolatedParagraphs) {
            let itemText = document.items[index]
            let source = sources.isEmpty ? nil : Self.fact(String(document.lines[index])).flatMap { sources[$0.digest] }
            guard itemText != nil || source != nil else { continue }
            add(index)
            add(index + 1, source: source, itemText: itemText)
        }
        add(document.lines.count)
        return sections
    }

    func saveMemory(_ value: String) throws {
        try saveMemory(value, expecting: nil)
    }

    func saveMemory(_ value: String, expecting baseline: String?) throws {
        try editMemory(kind: "edit") { state, text in
            if let baseline, !baseline.utf8.elementsEqual(text.utf8) { throw HistoryError.memoryChanged }
            state.reconcile(from: text, to: value)
            text = value
        }
    }

    func remember(_ value: String, source: String? = nil) throws {
        try editMemory(kind: "add") { state, text in
            for line in Self.lines(value) {
                guard let fact = Self.fact(line), !state.blocked.contains(fact.digest),
                      Self.entries(text)[fact.key] == nil else { continue }
                let evidence = try validEvidence(source)
                try state.add(body: fact.body, evidence: evidence, text: &text)
            }
        }
    }

    @discardableResult
    func updateMemory(replacing previous: String, with replacement: String, source: String? = nil) throws -> Bool {
        var changed = false
        try editMemory(kind: "replace") { state, text in
            guard let prior = Self.fact(previous), let proposed = Self.fact(replacement),
                  !replacement.contains(where: \.isNewline), prior.key != proposed.key,
                  !state.blocked.contains(proposed.digest),
                  let item = state.published(prior.digest), Self.entries(text)[proposed.key] == nil else { return }
            try state.replace(item, body: proposed.body, evidence: validEvidence(source), text: &text)
            changed = true
        }
        return changed
    }

    func tidy() throws -> String {
        var count = 0
        try editMemory(kind: "tidy") { _, text in
            let duplicates = Set(Self.entries(text).values.flatMap { $0.dropFirst() })
            count = duplicates.count
            if count > 0 {
                text = Self.lines(text).enumerated().compactMap { duplicates.contains($0.offset) ? nil : $0.element }
                    .joined(separator: "\n")
            }
        }
        return count == 0 ? "記憶に重複はありませんでした。" : "重複した記憶を \(count) 件まとめました。"
    }

    private static let tombstoneName = ".memory-tombstones.json"

    func readTombstones() throws -> Set<String> {
        let value = try readText(Self.tombstoneName)
        guard !value.isEmpty else { return [] }
        return try JSONDecoder().decode(Set<String>.self, from: Data(value.utf8))
    }

    private static func lines(_ value: String) -> [String] {
        value.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    }

    static func entries(_ value: String) -> [String: [Int]] {
        let lines = lines(value)
        var fence: String?
        var result: [String: [Int]] = [:]
        for (i, line) in lines.enumerated() {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if let marker = ["```", "~~~"].first(where: { trimmed.hasPrefix($0) }) {
                if fence == nil { fence = marker }
                else if fence == marker { fence = nil }
                continue
            }
            guard fence == nil, line == trimmed, let entry = fact(line) else { continue }
            if i + 1 < lines.count, lines[i + 1].first?.isWhitespace == true,
               !lines[i + 1].trimmingCharacters(in: .whitespaces).isEmpty {
                continue
            }
            result[entry.key, default: []].append(i)
        }
        return result
    }

    static func fact(_ line: String) -> (key: String, body: String, digest: String)? {
        var body = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty, let first = body.first, !"#>|<`~".contains(first) else { return nil }
        if body.hasPrefix("- ") || body.hasPrefix("* ") || body.hasPrefix("+ ") {
            body = String(body.dropFirst(2)).trimmingCharacters(in: .whitespaces)
        }
        guard !body.isEmpty, body.range(of: #"^[-*_ =]+$"#, options: .regularExpression) == nil else { return nil }
        let withoutDate = body.replacingOccurrences(
            of: #"^\d{4}-\d{2}-\d{2}(?:\s*[:–—-]\s*|\s+)"#, with: "", options: .regularExpression
        )
        let factText = withoutDate.components(separatedBy: " · from: ")[0]
        let key = factText.precomposedStringWithCanonicalMapping.lowercased()
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
            .trimmingCharacters(in: CharacterSet(charactersIn: ".。"))
        guard !key.isEmpty else { return nil }
        return (key, body, digest(key))
    }

    static func digest(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).hexString
    }

    func readText(_ name: String) throws -> String {
        let url = folder.appendingPathComponent(name)
        try Self.checkRegularFile(url)
        do {
            return try String(contentsOf: url, encoding: .utf8)
        } catch let error as NSError where error.domain == NSCocoaErrorDomain && error.code == NSFileReadNoSuchFileError {
            return ""
        }
    }

    func writeText(_ value: String, to name: String) throws {
        let url = folder.appendingPathComponent(name)
        try Self.checkRegularFile(url)
        try value.write(to: url, atomically: true, encoding: .utf8)
    }
}
