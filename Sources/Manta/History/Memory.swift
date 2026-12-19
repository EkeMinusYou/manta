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

private struct MemoryDocument {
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
    private static let memoryLock = NSLock()

    func soul() throws -> String { try readText("SOUL.md") }
    func memory() throws -> String { try readText("MEMORY.md") }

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
        try Self.memoryLock.withLock {
            let old = try memory()
            if let baseline, old != baseline { throw HistoryError.memoryChanged }
            let new = Set(Self.entries(value).keys)
            let removed = Set(Self.entries(old).keys).subtracting(new)
            try recordRemoval(removed)
            try writeText(value, to: "MEMORY.md")
        }
    }

    func remember(_ value: String, source: String? = nil) throws {
        try Self.memoryLock.withLock {
            let previous = try memory()
            let tombstones = try readTombstones()
            var known = Set(Self.entries(previous).keys)
            let additions = Self.lines(value).compactMap { line -> String? in
                guard let entry = Self.fact(line),
                      !tombstones.contains(entry.digest),
                      known.insert(entry.key).inserted else { return nil }
                return "- " + entry.body
            }
            guard !additions.isEmpty else { return }
            let prefix = previous.isEmpty || previous.hasSuffix("\n") ? previous : previous + "\n"
            try writeText(prefix + additions.joined(separator: "\n") + "\n", to: "MEMORY.md")
            for entry in additions.compactMap(Self.fact) {
                try setMemorySource(source, for: entry.digest)
            }
        }
    }

    @discardableResult
    func updateMemory(replacing previous: String, with replacement: String, source: String? = nil) throws -> Bool {
        try Self.memoryLock.withLock {
            guard let prior = Self.fact(previous), let proposed = Self.fact(replacement),
                  !replacement.contains("\n"), !replacement.contains("\r"),
                  prior.key != proposed.key else { return false }
            let old = try memory()
            let entries = Self.entries(old)
            guard let indices = entries[prior.key], !indices.isEmpty,
                  try !readTombstones().contains(proposed.digest) else { return false }
            var lines = Self.lines(old)
            let replacementExists = entries[proposed.key] != nil
            for index in indices.reversed() {
                if index == indices.first, !replacementExists {
                    lines[index] = "- " + proposed.body
                } else {
                    lines.remove(at: index)
                }
            }
            try recordRemoval([prior.key])
            try writeText(lines.joined(separator: "\n"), to: "MEMORY.md")
            if !replacementExists { try setMemorySource(source, for: proposed.digest) }
            return true
        }
    }

    func tidy() throws -> String {
        try Self.memoryLock.withLock {
            let old = try memory()
            let duplicateIndices = Set(Self.entries(old).values.flatMap { $0.dropFirst() })
            guard !duplicateIndices.isEmpty else { return "記憶に重複はありませんでした。" }
            let updated = Self.lines(old).enumerated().compactMap { index, line in
                duplicateIndices.contains(index) ? nil : line
            }.joined(separator: "\n")
            try writeText(updated, to: "MEMORY.md")
            return "重複した記憶を \(duplicateIndices.count) 件まとめました。"
        }
    }

    private static let tombstoneName = ".memory-tombstones.json"

    private func readTombstones() throws -> Set<String> {
        let value = try readText(Self.tombstoneName)
        guard !value.isEmpty else { return [] }
        return try JSONDecoder().decode(Set<String>.self, from: Data(value.utf8))
    }

    private func recordRemoval(_ removed: Set<String>) throws {
        guard !removed.isEmpty else { return }
        var persisted = try readTombstones()
        persisted.formUnion(removed.map(Self.digest))
        for key in removed { try setMemorySource(nil, for: Self.digest(key)) }
        let data = try JSONEncoder().encode(persisted.sorted())
        try writeText(String(decoding: data, as: UTF8.self), to: Self.tombstoneName)
    }

    private static func lines(_ value: String) -> [String] {
        value.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    }

    private static func entries(_ value: String) -> [String: [Int]] {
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

    private static func fact(_ line: String) -> (key: String, body: String, digest: String)? {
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

    private static func digest(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).hexString
    }

    private func readText(_ name: String) throws -> String {
        let url = folder.appendingPathComponent(name)
        try Self.checkRegularFile(url)
        do {
            return try String(contentsOf: url, encoding: .utf8)
        } catch let error as NSError where error.domain == NSCocoaErrorDomain && error.code == NSFileReadNoSuchFileError {
            return ""
        }
    }

    private func writeText(_ value: String, to name: String) throws {
        let url = folder.appendingPathComponent(name)
        try Self.checkRegularFile(url)
        try value.write(to: url, atomically: true, encoding: .utf8)
    }
}
