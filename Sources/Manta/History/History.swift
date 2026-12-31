import Foundation
import SQLite3

struct AnswerAuthor: Codable, Equatable {
    let name: String
    let choice: Choice
}

struct OutlineEntry: Identifiable, Equatable, Sendable {
    let id: String
    let date: Date
    let request: String
    let response: String?
    let responseID: String?
}

final class History {
    let folder: URL
    private var database: OpaquePointer?
    private let databaseLock = NSRecursiveLock()

    init(folder: URL) throws {
        self.folder = folder
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let path = folder.appendingPathComponent("manta-history.sqlite3")
        for name in [path.lastPathComponent, path.lastPathComponent + "-wal", path.lastPathComponent + "-shm"] {
            try Self.checkRegularFile(folder.appendingPathComponent(name))
        }

        var handle: OpaquePointer?
        let status = sqlite3_open_v2(
            path.path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil
        )
        guard status == SQLITE_OK, let handle else {
            if let handle { sqlite3_close(handle) }
            throw HistoryError.database("履歴データベースを開けません。")
        }
        database = handle
        sqlite3_busy_timeout(handle, 3_000)
        do {
            try execute("""
                CREATE TABLE IF NOT EXISTS message (
                    seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL,
                    date REAL NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, source TEXT
                );
                CREATE INDEX IF NOT EXISTS message_date ON message(date, seq);
                CREATE INDEX IF NOT EXISTS message_user_date ON message(date, seq) WHERE role = 'user';
                CREATE TABLE IF NOT EXISTS legacy_import (
                    path TEXT PRIMARY KEY, stamp TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS legacy_message_scope (
                    seq INTEGER PRIMARY KEY, is_internal INTEGER NOT NULL
                );
                CREATE VIEW IF NOT EXISTS conversation_message AS
                    SELECT message.* FROM message WHERE NOT EXISTS (
                        SELECT 1 FROM legacy_message_scope
                        WHERE legacy_message_scope.seq = message.seq AND is_internal = 1
                    );
                CREATE TABLE IF NOT EXISTS memory_state (
                    slot TEXT PRIMARY KEY, payload TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS memory_version (
                    id TEXT PRIMARY KEY, subject TEXT NOT NULL, start REAL NOT NULL,
                    end REAL, payload TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS memory_subject_time ON memory_version(subject, start, end);
                CREATE TABLE IF NOT EXISTS memory_event (
                    generation INTEGER PRIMARY KEY, recorded REAL NOT NULL,
                    operation TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, versions TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS memory_source (
                    digest TEXT PRIMARY KEY, message_id TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS message_context (
                    message_id TEXT PRIMARY KEY, excerpt TEXT, request_id TEXT
                );
                CREATE INDEX IF NOT EXISTS answer_request ON message_context(request_id);
                CREATE TABLE IF NOT EXISTS answer_author (
                    answer_id TEXT PRIMARY KEY, author TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS native_children (
                    owner_id TEXT PRIMARY KEY, report TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS usage_call (
                    recorded REAL NOT NULL, account TEXT NOT NULL, session TEXT NOT NULL, samples TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS usage_account_date ON usage_call(account, recorded);
                CREATE TABLE IF NOT EXISTS schedule_suggestion (
                    answer_id TEXT PRIMARY KEY, suggestion TEXT NOT NULL
                );
                """)
            try importLegacy()
        } catch {
            sqlite3_close(handle)
            database = nil
            throw error
        }
    }

    deinit {
        if let database { sqlite3_close(database) }
    }

    func append(_ message: Message, author: AnswerAuthor? = nil) throws {
        guard message.quote != nil || message.requestID != nil || message.suggestion != nil || message.children != nil
        else { return try insert(message) }
        try transaction {
            if message.quote != nil {
                guard let source = message.sourceID, try position(of: source) != nil else {
                    throw HistoryError.database("返信先がこの Bot の履歴に見つかりません。")
                }
            }
            if let request = message.requestID, try position(of: request) == nil {
                throw HistoryError.database("依頼がこの Bot の履歴に見つかりません。")
            }
            try insert(message)
            _ = try query(
                "INSERT INTO message_context(message_id, excerpt, request_id) SELECT ?, ?, ? WHERE changes() = 1",
                [.text(message.id), message.quote.map(Value.text) ?? .null, message.requestID.map(Value.text) ?? .null]
            ) { _ in }
            if let rows = message.children {
                let data = try JSONEncoder().encode(rows)
                _ = try query(
                    "INSERT INTO native_children(owner_id, report) SELECT ?, ? WHERE changes() = 1",
                    [.text(message.id), .text(String(decoding: data, as: UTF8.self))]
                ) { _ in }
            }
            guard message.role == "assistant", message.requestID != nil else { return }
            if let author {
                let data = try JSONEncoder().encode(author)
                _ = try query(
                    "INSERT INTO answer_author(answer_id, author) SELECT ?, ? WHERE changes() = 1",
                    [.text(message.id), .text(String(decoding: data, as: UTF8.self))]
                ) { _ in }
            }
            if let suggestion = message.suggestion {
                let data = try JSONEncoder().encode(suggestion)
                _ = try query(
                    "INSERT INTO schedule_suggestion(answer_id, suggestion) SELECT ?, ? WHERE changes() = 1",
                    [.text(message.id), .text(String(decoding: data, as: UTF8.self))]
                ) { _ in }
            }
        }
    }

    func author(of id: String) throws -> AnswerAuthor? {
        let values = try query("SELECT author FROM answer_author WHERE answer_id = ?", [.text(id)]) {
            Self.string($0, 0) ?? ""
        }
        guard let value = values.first else { return nil }
        return try JSONDecoder().decode(AnswerAuthor.self, from: Data(value.utf8))
    }

    func setMemorySource(_ source: String?, for digest: String) throws {
        _ = try query("DELETE FROM memory_source WHERE digest = ?", [.text(digest)]) { _ in }
        guard let source else { return }
        _ = try query("""
            INSERT INTO memory_source(digest, message_id)
            SELECT ?, id FROM conversation_message WHERE id = ? AND role = 'user'
            """, [.text(digest), .text(source)]) { _ in }
    }

    func memorySources() throws -> [String: MemorySource] {
        let rows = try query("""
            SELECT digest, id, date FROM memory_source JOIN conversation_message ON message_id = id
            """, []) { row in
            (Self.string(row, 0) ?? "", MemorySource(
                id: Self.string(row, 1) ?? "",
                date: Date(timeIntervalSince1970: sqlite3_column_double(row, 2))))
        }
        return Dictionary(uniqueKeysWithValues: rows)
    }

    func message(_ id: String) throws -> Message? {
        try messages("WHERE id = ? LIMIT 1", [.text(id)]).first
    }

    func matchingIDs(_ ids: [String], containing term: String) throws -> Set<String> {
        guard !term.isEmpty else { return [] }
        var found = Set<String>()
        for offset in stride(from: 0, to: ids.count, by: 200) {
            try Task.checkCancellation()
            let chunk = ids[offset..<min(offset + 200, ids.count)]
            let slots = Array(repeating: "?", count: chunk.count).joined(separator: ",")
            let matches = try query("""
                SELECT id FROM conversation_message
                WHERE id IN (\(slots)) AND instr(lower(text), lower(?)) > 0
                """, chunk.map(Value.text) + [.text(term)]) { Self.string($0, 0) ?? "" }
            found.formUnion(matches)
        }
        return found
    }

    func excerpt(_ id: String) throws -> String? {
        try query("SELECT substr(text, 1, 160) FROM conversation_message WHERE id = ?", [.text(id)]) {
            Self.string($0, 0)
        }.first ?? nil
    }

    func recent(limit: Int) throws -> [Message] {
        guard limit > 0 else { return [] }
        return try messages(
            "WHERE 1 ORDER BY date DESC, seq DESC LIMIT ?",
            [.integer(Int64(limit))]
        ).reversed()
    }

    func search(_ term: String, before id: String? = nil, limit: Int = 40) throws -> [Message] {
        let term = term.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty, limit > 0 else { return [] }
        return try databaseLock.withLock {
            var condition = "WHERE instr(lower(text), lower(?)) > 0"
            var values: [Value] = [.text(term)]
            if let id {
                guard let position = try position(of: id) else { return [] }
                condition += " AND (date, seq) < (?, ?)"
                values += position
            }
            return try messages(condition + " ORDER BY date DESC, seq DESC LIMIT ?",
                                values + [.integer(Int64(limit))])
        }
    }

    func outline(before id: String? = nil, day: Date? = nil, limit: Int = 60) throws -> [OutlineEntry] {
        guard limit > 0 else { return [] }
        return try databaseLock.withLock {
            var whereClause = "request.role = 'user'"
            var values: [Value] = []
            if let id {
                guard let position = try position(of: id) else { return [] }
                whereClause += " AND (request.date, request.seq) < (?, ?)"
                values += position
            }
            if let day {
                guard let interval = Calendar.current.dateInterval(of: .day, for: day) else { return [] }
                whereClause += " AND request.date >= ? AND request.date < ?"
                values += [.number(interval.start.timeIntervalSince1970), .number(interval.end.timeIntervalSince1970)]
            }
            values.append(.integer(Int64(limit)))
            return try query("""
                SELECT request.id, request.date, substr(request.text, 1, 220),
                       substr(answer.text, 1, 220), answer.id
                FROM conversation_message AS request
                LEFT JOIN conversation_message AS answer ON answer.id = coalesce(
                    (SELECT message_id FROM message_context WHERE request_id = request.id
                     ORDER BY rowid LIMIT 1),
                    (SELECT CASE WHEN next.role = 'assistant' AND context.request_id IS NULL THEN next.id END
                     FROM conversation_message AS next
                     LEFT JOIN message_context AS context ON context.message_id = next.id
                     WHERE (next.date, next.seq) > (request.date, request.seq)
                         AND next.role IN ('user', 'assistant')
                     ORDER BY next.date, next.seq LIMIT 1)
                )
                WHERE \(whereClause)
                ORDER BY request.date DESC, request.seq DESC LIMIT ?
                """, values) { row in
                    OutlineEntry(
                        id: Self.string(row, 0) ?? "",
                        date: Date(timeIntervalSince1970: sqlite3_column_double(row, 1)),
                        request: Self.string(row, 2) ?? "",
                        response: Self.string(row, 3),
                        responseID: Self.string(row, 4)
                    )
                }
        }
    }

    func outlineDays() throws -> [Date] {
        let dates = try query("""
            SELECT date FROM conversation_message
            WHERE role = 'user' ORDER BY date DESC, seq DESC
            """, []) { sqlite3_column_double($0, 0) }
        let calendar = Calendar.current
        var days: [Date] = []
        for date in dates where days.last.map({ date < $0.timeIntervalSince1970 }) ?? true {
            days.append(calendar.startOfDay(for: Date(timeIntervalSince1970: date)))
        }
        return days
    }

    func messages(before id: String, limit: Int) throws -> [Message] {
        guard limit > 0 else { return [] }
        return try databaseLock.withLock {
            guard let position = try position(of: id) else { return [] }
            return try messages(
                "WHERE (date, seq) < (?, ?) ORDER BY date DESC, seq DESC LIMIT ?",
                position + [.integer(Int64(limit))]
            ).reversed()
        }
    }

    func messages(after id: String, limit: Int) throws -> [Message] {
        guard limit > 0 else { return [] }
        return try databaseLock.withLock {
            guard let position = try position(of: id) else { return [] }
            return try messages(
                "WHERE (date, seq) > (?, ?) ORDER BY date, seq LIMIT ?",
                position + [.integer(Int64(limit))]
            )
        }
    }

    func surrounding(_ id: String, radius: Int = 24) throws -> [Message] {
        try databaseLock.withLock {
            guard let position = try position(of: id) else { return [] }
            let limit = Int64(min(max(0, radius), Int.max - 1))
            let before = try messages(
                "WHERE (date, seq) < (?, ?) ORDER BY date DESC, seq DESC LIMIT ?",
                position + [.integer(limit)]
            )
            let after = try messages(
                "WHERE (date, seq) >= (?, ?) ORDER BY date, seq LIMIT ?",
                position + [.integer(limit + 1)]
            )
            return Array(before.reversed()) + after
        }
    }

    func through(_ id: String) throws -> [Message] {
        try surrounding(id, radius: 4)
    }

    private func position(of id: String) throws -> [Value]? {
        try query("SELECT date, seq FROM conversation_message WHERE id = ?", [.text(id)]) { row in
            [Value.number(sqlite3_column_double(row, 0)), .integer(sqlite3_column_int64(row, 1))]
        }.first
    }

    private func messages(_ clause: String, _ values: [Value]) throws -> [Message] {
        try query("""
            SELECT id, date, role, text, source, message_context.excerpt, message_context.request_id,
                   schedule_suggestion.suggestion, native_children.report
            FROM conversation_message LEFT JOIN message_context ON message_context.message_id = id
            LEFT JOIN native_children ON native_children.owner_id = id
            LEFT JOIN schedule_suggestion ON schedule_suggestion.answer_id = id
            """ + " " + clause, values) { row in
            Message(
                id: Self.string(row, 0) ?? "",
                date: Date(timeIntervalSince1970: sqlite3_column_double(row, 1)),
                role: Self.string(row, 2) ?? "",
                text: Self.string(row, 3) ?? "",
                sourceID: Self.string(row, 4), quote: Self.string(row, 5), requestID: Self.string(row, 6),
                suggestion: Self.string(row, 7).flatMap {
                    try? JSONDecoder().decode(ScheduleSuggestion.self, from: Data($0.utf8))
                }, children: Self.string(row, 8).flatMap {
                    try? JSONDecoder().decode([NativeChild].self, from: Data($0.utf8))
                }
            )
        }
    }

    private func insert(_ message: Message) throws {
        _ = try query("""
            INSERT INTO message(id, date, role, text, source) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(id) DO NOTHING
            """, [
                .text(message.id), .number(message.date.timeIntervalSince1970),
                .text(message.role), .text(message.text), message.sourceID.map(Value.text) ?? .null
            ]) { _ in }
    }

    func insertLegacy(_ message: Message, isInternal: Bool) throws {
        try insert(message)
        _ = try query("""
            INSERT INTO legacy_message_scope(seq, is_internal)
            SELECT seq, ? FROM message WHERE id = ?
            ON CONFLICT(seq) DO UPDATE SET is_internal = excluded.is_internal
            WHERE excluded.is_internal < legacy_message_scope.is_internal
            """, [.integer(isInternal ? 1 : 0), .text(message.id)]) { _ in }
    }

    func legacyStamp(_ path: String) throws -> String? {
        try query("SELECT stamp FROM legacy_import WHERE path = ?", [.text(path)]) { Self.string($0, 0) }
            .first ?? nil
    }

    func setLegacyStamp(_ path: String, _ stamp: String) throws {
        _ = try query("""
            INSERT INTO legacy_import(path, stamp) VALUES (?, ?)
            ON CONFLICT(path) DO UPDATE SET stamp = excluded.stamp
            """, [.text(path), .text(stamp)]) { _ in }
    }

    func transaction(_ write: () throws -> Void) throws {
        try databaseLock.withLock {
            try execute("BEGIN IMMEDIATE")
            do {
                try write()
                try execute("COMMIT")
            } catch {
                try? execute("ROLLBACK")
                throw error
            }
        }
    }

    private func execute(_ sql: String) throws {
        try databaseLock.withLock {
            guard sqlite3_exec(database, sql, nil, nil, nil) == SQLITE_OK else { throw databaseError }
        }
    }

    enum Value {
        case text(String), number(Double), integer(Int64), null
    }

    func query<T>(
        _ sql: String, _ values: [Value], row: (OpaquePointer) -> T
    ) throws -> [T] {
        try databaseLock.withLock {
            var statement: OpaquePointer?
            guard sqlite3_prepare_v2(database, sql, -1, &statement, nil) == SQLITE_OK, let statement else {
                throw databaseError
            }
            defer { sqlite3_finalize(statement) }
            for (i, value) in values.enumerated() {
                let index = Int32(i + 1)
                let status: Int32
                switch value {
                case .text(let value):
                    status = value.withCString { sqlite3_bind_text(
                        statement, index, $0, Int32(value.utf8.count), unsafeBitCast(-1, to: sqlite3_destructor_type.self)
                    ) }
                case .number(let value):
                    status = sqlite3_bind_double(statement, index, value)
                case .integer(let value):
                    status = sqlite3_bind_int64(statement, index, value)
                case .null:
                    status = sqlite3_bind_null(statement, index)
                }
                guard status == SQLITE_OK else { throw databaseError }
            }
            var rows: [T] = []
            while true {
                switch sqlite3_step(statement) {
                case SQLITE_ROW: rows.append(row(statement))
                case SQLITE_DONE: return rows
                default: throw databaseError
                }
            }
        }
    }

    static func string(_ row: OpaquePointer, _ column: Int32) -> String? {
        guard let bytes = sqlite3_column_text(row, column) else { return nil }
        return String(decoding: UnsafeBufferPointer(start: bytes, count: Int(sqlite3_column_bytes(row, column))), as: UTF8.self)
    }

    private var databaseError: HistoryError {
        .database(String(cString: sqlite3_errmsg(database)))
    }

    static func checkRegularFile(_ url: URL) throws {
        let attributes: [FileAttributeKey: Any]
        do {
            attributes = try FileManager.default.attributesOfItem(atPath: url.path)
        } catch let error as NSError where error.domain == NSCocoaErrorDomain &&
            [NSFileNoSuchFileError, NSFileReadNoSuchFileError].contains(error.code) {
            return
        }
        guard attributes[.type] as? FileAttributeType == .typeRegular,
              (attributes[.referenceCount] as? NSNumber)?.intValue == 1 else {
            throw HistoryError.notRegularFile(url.lastPathComponent)
        }
    }
}

enum HistoryError: LocalizedError {
    case database(String)
    case notRegularFile(String)
    case memoryChanged

    var errorDescription: String? {
        switch self {
        case .database(let detail): "履歴の保存に失敗しました。\(detail)"
        case .notRegularFile(let name): "\(name) は通常のファイルではありません。"
        case .memoryChanged: "編集中に記憶が更新されました。最新の内容を開き直してください。"
        }
    }
}
