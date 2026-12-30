import Foundation

struct MemoryEvidence: Codable, Equatable {
    let decision: String
    var reason: String?
    var condition: String?
    var ids: [String] { [decision, reason, condition].compactMap { $0 } }
}

struct MemoryVersion: Codable, Equatable, Identifiable {
    var id = UUID().uuidString
    var subject = UUID().uuidString
    var previous: String?
    var parent: String?
    var topic: String?
    var scope: String?
    var body: String
    var evidence: [MemoryEvidence] = []
    var start = Date()
    var end: Date?
    var zone = TimeZone.current.identifier
    var published = false
    var disputed = false
    var counterexample: String?
    var pattern: String?
    var root: String?
    var digest: String { History.fact(body)?.digest ?? History.digest(body) }
    func active(_ date: Date) -> Bool { start <= date && (end.map { date < $0 } ?? true) }
    var key: String? { topic.map { History.digest((scope ?? "") + "\n" + $0) } }
}

struct MemoryLedger: Codable, Equatable {
    var generation = 0
    var fingerprint = ""
    var versions = [MemoryVersion]()
    var blocked = Set<String>()
    var suppressed = Set<String>()
    var removedTopics = Set<String>()
    var activeExceptions = Set<String>()
    var infer = true
    var rejectedPatterns = Set<String>()

    func published(_ digest: String) -> MemoryVersion? {
        versions.first { $0.published && $0.digest == digest }
    }

    mutating func forget(_ subject: String) {
        let removed = versions.filter { $0.subject == subject || $0.parent == subject }
        blocked.formUnion(removed.map(\.digest))
        removedTopics.formUnion(removed.compactMap(\.key))
        suppressed.formUnion(removed.compactMap(\.counterexample))
        suppressed.formUnion(removed.flatMap { $0.evidence.flatMap(\.ids) })
        versions.removeAll { $0.subject == subject || $0.parent == subject }
    }

    // Reconcile only unambiguous, independently editable Markdown items.
    mutating func reconcile(from old: String?, to text: String, sources: [String: MemorySource] = [:]) {
        let document = MemoryDocument(text)
        let items = document.items.keys.sorted().compactMap { index in
            History.fact(String(document.lines[index]))
        }
        let counts = Dictionary(grouping: items, by: \.digest)
        if let old {
            let removed = Set(History.entries(old).keys).subtracting(History.entries(text).keys)
            blocked.formUnion(removed.map(History.digest))
        }
        for item in versions where item.published {
            let matches = counts[item.digest] ?? []
            if matches.count != 1 || matches.first?.body != item.body { forget(item.subject) }
        }
        var known = Set(versions.filter(\.published).map(\.digest))
        for item in items where known.insert(item.digest).inserted {
            let source = counts[item.digest]?.count == 1 ? sources[item.digest] : nil
            versions.append(MemoryVersion(body: item.body,
                evidence: source.map { [MemoryEvidence(decision: $0.id)] } ?? [],
                start: source?.date ?? Date(), published: true))
        }
    }

    mutating func add(body: String, evidence: [MemoryEvidence], text: inout String) throws {
        try publish(MemoryVersion(body: body, evidence: evidence), replacing: nil, text: &text)
    }

    mutating func replace(_ old: MemoryVersion, body: String, evidence: [MemoryEvidence], text: inout String) throws {
        let next = MemoryVersion(subject: old.subject, previous: old.id, topic: old.topic, scope: old.scope,
                                 body: body, evidence: evidence)
        try publish(next, replacing: old, text: &text)
    }

    mutating func publish(_ version: MemoryVersion, replacing old: MemoryVersion?, text: inout String) throws {
        var version = version
        if let old {
            guard let index = versions.firstIndex(where: { $0.id == old.id && $0.published }) else {
                throw HistoryError.memoryChanged
            }
            let doc = MemoryDocument(text)
            let matches = doc.items.filter { History.fact($0.value)?.digest == old.digest }
            guard matches.count == 1, let (line, body) = matches.first else { throw HistoryError.memoryChanged }
            let section = MemorySection(id: line, text: String(doc.lines[line]), source: nil, itemText: body)
            text = try MemoryChange.replace(section, version.body).applied(to: text)
            versions[index].published = false
            versions[index].end = version.start
            blocked.insert(old.digest)
        } else {
            text = try MemoryChange.append(version.body).applied(to: text)
        }
        version.published = true
        versions.removeAll { $0.id == version.id }
        versions.append(version)
    }

    mutating func advance(_ date: Date, text: inout String) throws {
        for next in versions where !next.published && next.parent == nil && next.end == nil
            && !next.disputed && next.start <= date {
            let old = versions.first { $0.subject == next.subject && $0.published }
            guard old?.id == next.previous, published(next.digest) == nil, old?.disputed != true else {
                // An intervening manual edit wins over a pending change.
                versions.removeAll { $0.id == next.id }
                suppressed.formUnion(next.evidence.flatMap(\.ids))
                continue
            }
            try publish(next, replacing: old, text: &text)
        }
    }
}

struct MemorySnapshot {
    var text: String
    var ledger: MemoryLedger
}

private struct MemoryCommit: Codable {
    var before: String
    var ledger: MemoryLedger
    var operation: String
    var kind: String
    var recorded: Date
    var changed: [String]
}

extension History {
    func validEvidence(_ source: String?) throws -> [MemoryEvidence] {
        guard let source, try message(source)?.role == "user" else { return [] }
        return [MemoryEvidence(decision: source)]
    }

    private func payload<T: Decodable>(_ type: T.Type, slot: String) throws -> T? {
        let rows = try query("SELECT payload FROM memory_state WHERE slot = ?", [.text(slot)]) {
            Self.string($0, 0) ?? ""
        }
        guard let value = rows.first else { return nil }
        return try JSONDecoder().decode(T.self, from: Data(value.utf8))
    }

    private func put<T: Encodable>(_ value: T, slot: String) throws {
        let data = try JSONEncoder().encode(value)
        _ = try query("INSERT OR REPLACE INTO memory_state(slot,payload) VALUES (?,?)",
                      [.text(slot), .text(String(decoding: data, as: UTF8.self))]) { _ in }
    }

    // Before 0.8.38 the initial snapshot always contained false. Preserve any reviewed settings.
    private func resolvedInference(_ ledger: MemoryLedger) throws -> Bool {
        guard !ledger.infer else { return true }
        return try query("SELECT 1 FROM memory_event WHERE kind = 'review' LIMIT 1", []) { _ in true }.isEmpty
    }

    func inferenceEnabled() throws -> Bool {
        try Self.memoryLock.withLock {
            let metadata = try payload(MemoryLedger.self, slot: "current") ?? MemoryLedger()
            return try resolvedInference(metadata)
        }
    }

    private func currentLedger() throws -> MemoryLedger? {
        // Read metadata and all retained versions from the same SQLite snapshot.
        let rows = try query("""
            SELECT payload FROM (
                SELECT 0 AS position, payload FROM memory_state WHERE slot = 'current'
                UNION ALL SELECT rowid, payload FROM memory_version
            ) ORDER BY position
            """, []) { Self.string($0, 0) ?? "" }
        guard let metadata = rows.first else { return nil }
        let decoder = JSONDecoder()
        var ledger = try decoder.decode(MemoryLedger.self, from: Data(metadata.utf8))
        ledger.versions = try rows.dropFirst().map { try decoder.decode(MemoryVersion.self, from: Data($0.utf8)) }
        return ledger
    }

    private func finalize(_ commit: MemoryCommit) throws {
        try transaction {
            var metadata = commit.ledger
            metadata.versions = []
            try put(metadata, slot: "current")
            let changed = Set(commit.changed)
            let retained = commit.ledger.versions.filter { changed.contains($0.id) }
            for id in changed.subtracting(retained.map(\.id)) {
                _ = try query("DELETE FROM memory_version WHERE id = ?", [.text(id)]) { _ in }
            }
            let encoder = JSONEncoder()
            for version in retained {
                let json = try encoder.encode(version)
                _ = try query("""
                    INSERT INTO memory_version(id,subject,start,end,payload) VALUES (?,?,?,?,?)
                    ON CONFLICT(id) DO UPDATE SET end = excluded.end, payload = excluded.payload
                    """, [.text(version.id), .text(version.subject), .number(version.start.timeIntervalSince1970),
                          version.end.map { .number($0.timeIntervalSince1970) } ?? .null,
                          .text(String(decoding: json, as: UTF8.self))]) { _ in }
            }
            _ = try query("INSERT INTO memory_event VALUES (?,?,?,?,?)", [
                .integer(Int64(commit.ledger.generation)), .number(commit.recorded.timeIntervalSince1970),
                .text(commit.operation), .text(commit.kind), .text(commit.changed.joined(separator: ","))
            ]) { _ in }
            let projected = Dictionary(uniqueKeysWithValues: commit.ledger.versions.filter(\.published).map {
                ($0.digest, $0.evidence.first?.decision)
            })
            let existing = try memorySources()
            for (key, source) in existing where (projected[key] ?? nil) != source.id
                && (projected.keys.contains(key) || metadata.blocked.contains(key)) {
                try setMemorySource(nil, for: key)
            }
            for (key, source) in projected where source != existing[key]?.id {
                try setMemorySource(source, for: key)
            }
            _ = try query("DELETE FROM memory_state WHERE slot = 'pending'", []) { _ in }
        }
    }

    private func commitMemory(_ proposed: MemoryLedger, previous: MemoryLedger, before: String, after: String,
                              kind: String, operation: String, now: Date) throws -> MemoryLedger {
        var updated = proposed
        updated.fingerprint = Self.digest(after)
        updated.activeExceptions = Set(updated.versions.filter { $0.parent != nil && $0.active(now) }.map(\.id))
        guard previous != updated else { return previous }
        updated.generation += 1
        let prior = Dictionary(uniqueKeysWithValues: previous.versions.map { ($0.id, $0) })
        let deleted = Set(prior.keys).subtracting(updated.versions.map(\.id))
        let changed = updated.versions.filter { prior[$0.id] != $0 }.map(\.id)
        let commit = MemoryCommit(before: Self.digest(before), ledger: updated, operation: operation,
                                  kind: kind, recorded: now, changed: changed + deleted.sorted())
        if commit.before != updated.fingerprint {
            try put(commit, slot: "pending")
            guard try readText("MEMORY.md").utf8.elementsEqual(before.utf8) else { throw HistoryError.memoryChanged }
            try writeText(after, to: "MEMORY.md")
        }
        try finalize(commit)
        return updated
    }

    // The Runtime is the only writer. UI mirrors may read but never finish a pending edit.
    private func loadMemory(now: Date, mirror: Bool) throws -> MemorySnapshot {
        var text = try readText("MEMORY.md")
        let digest = Self.digest(text)
        if let pending = try payload(MemoryCommit.self, slot: "pending") {
            guard !mirror else { throw HistoryError.memoryChanged }
            if digest == pending.ledger.fingerprint {
                try finalize(pending)
            } else {
                _ = try query("DELETE FROM memory_state WHERE slot = 'pending'", []) { _ in }
                if digest != pending.before {
                    // Keep the external edit and require the caller to reload before applying any proposal.
                    throw HistoryError.memoryChanged
                }
            }
        }
        let stored = try currentLedger()
        let previous = stored ?? MemoryLedger()
        var ledger = previous
        ledger.infer = try resolvedInference(previous)
        if stored == nil {
            ledger.blocked = try readTombstones()
            ledger.reconcile(from: nil, to: text, sources: try memorySources())
        } else if digest != ledger.fingerprint {
            ledger.reconcile(from: nil, to: text)
        }
        let before = text
        try ledger.advance(now, text: &text)
        if !mirror {
            ledger = try commitMemory(ledger, previous: previous, before: before, after: text,
                                      kind: stored == nil ? "import" : "sync", operation: UUID().uuidString, now: now)
        }
        return MemorySnapshot(text: text, ledger: ledger)
    }

    func memorySnapshot(now: Date = Date(), mirror: Bool = false) throws -> MemorySnapshot {
        try Self.memoryLock.withLock { try loadMemory(now: now, mirror: mirror) }
    }

    func editMemory(kind: String, operation: String = UUID().uuidString, expecting: Int? = nil, now: Date = Date(),
                    _ edit: (inout MemoryLedger, inout String) throws -> Void) throws {
        try Self.memoryLock.withLock {
            let snapshot = try loadMemory(now: now, mirror: false)
            let replay = try query("SELECT 1 FROM memory_event WHERE operation = ?", [.text(operation)]) { _ in true }
            guard replay.isEmpty else { return }
            if let expecting, snapshot.ledger.generation != expecting { throw HistoryError.memoryChanged }
            var updated = snapshot
            try edit(&updated.ledger, &updated.text)
            _ = try commitMemory(updated.ledger, previous: snapshot.ledger, before: snapshot.text, after: updated.text,
                                 kind: kind, operation: operation, now: now)
        }
    }
}
