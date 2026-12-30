import Foundation

struct MemoryContext {
    var generation: Int
    var notes = ""
    var prior: [Message]?
    var visible = Set<String>()
    var subjects = Set<String>()
    var scopes = Set<String>()
    var snapshot: MemorySnapshot
    var allowLearning = true

    init(_ snapshot: MemorySnapshot) {
        self.snapshot = snapshot
        generation = snapshot.ledger.generation
    }
}

struct MemoryPattern: Identifiable {
    // Only low-risk workflow suggestions can be inferred, never arbitrary personal attributes.
    static let suggestions = [
        "入力を省く", "会話から設定案を作る", "操作手順を減らす", "要点を先に示す", "具体例を添える"
    ]
    var id: String
    var body: String
    var evidence: [MemoryVersion]
}

extension MemoryLedger {
    func patterns(at now: Date) -> [MemoryPattern] {
        guard infer else { return [] }
        let candidates = versions.filter { $0.published && $0.pattern != nil && $0.active(now) }
        let groups = Dictionary(grouping: candidates) { History.digest(($0.scope ?? "") + "\n" + ($0.pattern ?? "")) }
        return groups.compactMap { key, items -> MemoryPattern? in
            guard !rejectedPatterns.contains(key), let body = items.first?.pattern,
                  !items.contains(where: \.disputed), Set(items.compactMap(\.root)).count >= 3,
                  Set(items.compactMap(\.topic)).count >= 3,
                  Set(items.map { Calendar.current.startOfDay(for: $0.start) }).count >= 2 else { return nil }
            return MemoryPattern(id: key, body: body, evidence: items)
        }.sorted { $0.id < $1.id }
    }
}

extension History {
    static func memoryDate(_ string: String, zone: TimeZone = .current) throws -> Date {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zone
        formatter.dateFormat = "yyyy-MM-dd"
        guard let date = formatter.date(from: string), formatter.string(from: date) == string else {
            throw MantaError("記憶の適用日を確認できません。")
        }
        return date
    }

    static func safeMemory(_ value: String) -> Bool {
        !value.isEmpty && value.count <= 500 && !value.contains(where: \.isNewline)
            && value.range(of: #"(?i)(?:\b(?:bearer|basic)\s+\S{8,}|(?:api[_ -]?key|passw(?:or)?d|secret|token|パスワード|秘密鍵|トークン)\s*(?:[=:：]|は)\s*\S+|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[a-zA-Z0-9_-]{8,}|-----BEGIN .*PRIVATE KEY)"#,
                           options: .regularExpression) == nil
    }

    func learn(_ directives: [Directive], requestID: String, context: MemoryContext, now: Date = Date()) throws {
        let changes = directives.filter { $0.remember != nil }
        guard context.allowLearning, !changes.isEmpty, let request = try message(requestID),
              request.role == "user" else { return }
        try editMemory(kind: "conversation", operation: "request/" + requestID, expecting: context.generation, now: now) {
            state, text in
            let invalid = MantaError("記憶の内容または根拠を確認できなかったため、保存しませんでした。")
            guard !state.suppressed.contains(requestID),
                  !request.text.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix(">") else { throw invalid }
            for cmd in changes {
                guard let raw = cmd.remember, Self.safeMemory(raw), let fact = Self.fact(raw),
                      Self.safeMemory(fact.body),
                      cmd.topic.map({ Self.safeMemory($0) && $0.count <= 100 }) ?? true,
                      cmd.memoryScope.map(context.scopes.contains) ?? true,
                      cmd.change.map({ ["replace", "correct", "dispute"].contains($0) }) ?? true else { throw invalid }
                func evidenceID(_ value: String?) throws -> String? {
                    guard let value else { return nil }
                    if value == "current" { return requestID }
                    guard context.visible.contains(value), !state.suppressed.contains(value),
                          let original = try message(value), original.role == "user",
                          original.date <= request.date else { throw invalid }
                    return value
                }
                let evidence = try MemoryEvidence(decision: requestID, reason: evidenceID(cmd.reason),
                                                  condition: evidenceID(cmd.condition))
                let start = try cmd.starts.map { try Self.memoryDate($0) } ?? request.date
                let end = try cmd.until.map { try Self.memoryDate($0) }
                guard end.map({ $0 > start && $0 > now }) ?? true else { throw invalid }
                var version = MemoryVersion(topic: cmd.topic, scope: cmd.memoryScope, body: fact.body,
                                            evidence: [evidence], start: start, end: end)
                if let key = version.key, state.removedTopics.contains(key) { throw invalid }
                let previous: MemoryVersion?
                if let target = cmd.replace {
                    guard let prior = Self.fact(target), let found = state.published(prior.digest),
                          context.subjects.contains(found.id), Self.entries(text)[prior.key]?.count == 1,
                          found.scope == cmd.memoryScope, found.topic == nil || cmd.topic == nil || found.topic == cmd.topic
                    else { throw invalid }
                    previous = found
                    version.topic = found.topic ?? cmd.topic
                } else {
                    previous = nil
                }
                if state.blocked.contains(fact.digest) {
                    // Only a new, explicit return to a retained past version can supersede a change.
                    guard let previous, cmd.change == "replace", request.text.contains(fact.body),
                          state.versions.contains(where: { $0.subject == previous.subject && $0.digest == fact.digest })
                    else { throw invalid }
                }
                if cmd.change == "dispute" {
                    guard let previous, let index = state.versions.firstIndex(where: { $0.id == previous.id })
                    else { throw invalid }
                    state.versions[index].disputed = true
                    state.versions[index].counterexample = requestID
                    continue
                }
                if let pattern = cmd.pattern, state.infer, let topic = version.topic, !topic.isEmpty,
                   MemoryPattern.suggestions.contains(pattern), request.sourceID == nil,
                   previous == nil, end == nil {
                    version.pattern = pattern
                    version.root = requestID
                }
                if end != nil {
                    guard let previous, cmd.change == nil,
                          !state.versions.contains(where: {
                              $0.parent == previous.subject && ($0.end ?? .distantFuture) > start && $0.start < (end ?? .distantFuture)
                          }) else { throw invalid }
                    version.parent = previous.subject
                    state.versions.append(version)
                    continue
                }
                if let match = state.published(fact.digest) {
                    guard previous == nil || previous?.id == match.id, match.scope == version.scope,
                          !match.disputed else { throw invalid }
                    if let index = state.versions.firstIndex(where: { $0.id == match.id }),
                       !match.evidence.isEmpty, !match.evidence.contains(evidence) {
                        state.versions[index].evidence.append(evidence)
                    }
                    continue
                }
                guard !state.versions.contains(where: {
                    $0.parent == nil && $0.end == nil && $0.id != previous?.id &&
                        ($0.digest == fact.digest || ($0.key != nil && $0.key == version.key)
                            || $0.subject == previous?.subject)
                }) else { throw invalid }
                if let previous {
                    guard start >= previous.start || cmd.change == "correct"
                        || Calendar.current.isDate(start, inSameDayAs: request.date) else { throw invalid }
                    version.start = max(start, previous.start)
                    if cmd.change == "correct" {
                        guard start <= now else { throw invalid }
                        let withdrawn = state.versions.filter { $0.id == previous.id || $0.parent == previous.subject }
                        state.blocked.formUnion(withdrawn.map(\.digest))
                        state.suppressed.formUnion(withdrawn.flatMap { $0.evidence.flatMap(\.ids) })
                        state.versions.removeAll { $0.parent == previous.subject }
                    }
                    version.subject = previous.subject
                    version.previous = previous.id
                } else if cmd.change != nil { throw invalid }
                if start > now {
                    state.versions.append(version)
                } else {
                    try state.publish(version, replacing: previous, text: &text)
                    if cmd.change == "correct" { state.versions.removeAll { $0.id == previous?.id } }
                }
            }
        }
    }
}
