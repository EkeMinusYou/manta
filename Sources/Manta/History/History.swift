import Foundation
import SQLite3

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
                CREATE TABLE IF NOT EXISTS memory_source (
                    digest TEXT PRIMARY KEY, message_id TEXT NOT NULL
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

    func append(_ message: Message) throws {
        try insert(message)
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

    func recent(limit: Int) throws -> [Message] {
        guard limit > 0 else { return [] }
        return try messages(
            "WHERE 1 ORDER BY date DESC, seq DESC LIMIT ?",
            [.integer(Int64(limit))]
        ).reversed()
    }

    func search(_ term: String) throws -> [Message] {
        let term = term.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !term.isEmpty else { return [] }
        return try messages(
            "WHERE instr(lower(text), lower(?)) > 0 ORDER BY date DESC, seq DESC LIMIT 40",
            [.text(term)]
        )
    }

    func through(_ id: String) throws -> [Message] {
        try databaseLock.withLock {
            let cursor = try query(
                "SELECT date, seq FROM conversation_message WHERE id = ?", [.text(id)]
            ) { row in
                (sqlite3_column_double(row, 0), sqlite3_column_int64(row, 1))
            }.first
            guard let (date, sequence) = cursor else { return [] }
            let position: [Value] = [.number(date), .integer(sequence)]
            let before = try messages(
                "WHERE (date, seq) < (?, ?) ORDER BY date DESC, seq DESC LIMIT 4", position
            )
            let after = try messages(
                "WHERE (date, seq) >= (?, ?) ORDER BY date, seq LIMIT 5", position
            )
            return Array(before.reversed()) + after
        }
    }

    private func messages(_ clause: String, _ values: [Value]) throws -> [Message] {
        try query("SELECT id, date, role, text, source FROM conversation_message " + clause, values) { row in
            Message(
                id: Self.string(row, 0) ?? "",
                date: Date(timeIntervalSince1970: sqlite3_column_double(row, 1)),
                role: Self.string(row, 2) ?? "",
                text: Self.string(row, 3) ?? "",
                sourceID: Self.string(row, 4)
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

    private enum Value {
        case text(String), number(Double), integer(Int64), null
    }

    private func query<T>(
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

    private static func string(_ row: OpaquePointer, _ column: Int32) -> String? {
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
        guard attributes[.type] as? FileAttributeType == .typeRegular else {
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
