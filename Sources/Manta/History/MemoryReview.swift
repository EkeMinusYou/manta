import Foundation

struct MemoryReview {
    var generation = 0
    var infer = false
    var patterns = [MemoryPattern]()
}

enum MemoryAdjustment: Codable {
    case infer(Bool)
    case reject(String)
    case revise(String, String?)
    case confirm(String)
}

extension History {
    func reviewNotes(mirror: Bool) throws -> (String, String, [MemorySection], MemoryReview) {
        let now = Date()
        let snapshot = try memorySnapshot(now: now, mirror: mirror)
        let ledger = snapshot.ledger
        var sections = try memorySections(snapshot.text)
        for index in sections.indices {
            guard let text = sections[index].itemText, let digest = Self.fact(text)?.digest,
                  let version = ledger.published(digest) else { continue }
            sections[index].version = version
        }
        for item in ledger.versions where !item.published && (item.end ?? .distantFuture) > now {
            guard item.parent != nil || item.start > now else { continue }
            var source: MemorySource?
            if let id = item.evidence.first?.decision, let message = try message(id) {
                source = MemorySource(id: id, date: message.date)
            }
            let index = sections.firstIndex { $0.version?.subject == (item.parent ?? item.subject) }
            let section = MemorySection(id: -1 - sections.count, text: item.body, source: source,
                                        itemText: item.body, version: item)
            sections.insert(section, at: index.map { $0 + 1 } ?? sections.count)
        }
        let review = MemoryReview(generation: max(1, ledger.generation), infer: ledger.infer, patterns: ledger.patterns(at: now))
        return (try soul(), snapshot.text, sections, review)
    }

    func adjustMemory(_ action: MemoryAdjustment, expecting generation: Int) throws {
        try editMemory(kind: "review", expecting: generation) { ledger, _ in
            switch action {
            case .infer(let enabled):
                ledger.infer = enabled
                if !enabled {
                    for i in ledger.versions.indices {
                        ledger.versions[i].pattern = nil
                        ledger.versions[i].root = nil
                    }
                }
            case .reject(let id):
                guard let pattern = ledger.patterns(at: Date()).first(where: { $0.id == id }) else {
                    throw HistoryError.memoryChanged
                }
                ledger.rejectedPatterns.insert(id)
                for i in ledger.versions.indices where pattern.evidence.contains(ledger.versions[i]) {
                    ledger.versions[i].pattern = nil
                }
            case .confirm(let id):
                guard let index = ledger.versions.firstIndex(where: { $0.id == id && $0.disputed }) else {
                    throw HistoryError.memoryChanged
                }
                if let id = ledger.versions[index].counterexample { ledger.suppressed.insert(id) }
                ledger.versions[index].counterexample = nil
                ledger.versions[index].disputed = false
            case .revise(let id, let value):
                guard let index = ledger.versions.firstIndex(where: { $0.id == id && !$0.published }),
                      ledger.versions[index].parent != nil || ledger.versions[index].start > Date() else {
                    throw HistoryError.memoryChanged
                }
                var item = ledger.versions.remove(at: index)
                ledger.suppressed.formUnion(item.evidence.flatMap(\.ids))
                ledger.blocked.insert(item.digest)
                if let value {
                    guard Self.safeMemory(value), let fact = Self.fact(value),
                          ledger.published(fact.digest) == nil else { throw HistoryError.memoryChanged }
                    item.id = UUID().uuidString
                    item.body = fact.body
                    item.evidence = []
                    item.pattern = nil
                    ledger.versions.append(item)
                }
            }
        }
    }
}
