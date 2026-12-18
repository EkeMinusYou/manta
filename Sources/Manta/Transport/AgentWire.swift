import Foundation
import Darwin

func wireString(_ data: WireObject) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: data, options: [.sortedKeys, .withoutEscapingSlashes]), as: UTF8.self)
}

func dict(_ value: Any?) -> WireObject { value as? WireObject ?? [:] }
func str(_ value: Any?) -> String { value as? String ?? "" }

struct RPCFailure: LocalizedError {
    let method: String
    let message: String
    var errorDescription: String? { "\(method)\n\(message)" }
}

/// Buffered newline-delimited JSON. A single reader owns all protocol state.
final class AgentWire: @unchecked Sendable {
    private let input = Pipe()
    private let output = Pipe()
    private let errors = Pipe()
    private let writeLock = NSLock()
    private let stderrLock = NSLock()
    private let cancellationLock = NSLock()
    private var stderr = Data()
    private var buffer = Data()
    private var nextID = 0
    private var open = true
    private var cancellationMessage: WireObject?

    init(process: Process) {
        process.standardInput = input
        process.standardOutput = output
        process.standardError = errors
        _ = fcntl(input.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1)
        errors.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let bytes = handle.availableData
            guard !bytes.isEmpty, let self else { handle.readabilityHandler = nil; return }
            self.stderrLock.withLock {
                self.stderr.append(bytes)
                if self.stderr.count > 4_096 { self.stderr = Data(self.stderr.suffix(4_096)) }
            }
        }
    }

    func write(_ message: WireObject) throws {
        let bytes = try wireString(message).appending("\n").data(using: .utf8)!
        try writeLock.withLock {
            guard open else { throw CancellationError() }
            try input.fileHandleForWriting.write(contentsOf: bytes)
        }
    }

    func answer(_ id: Any, _ result: WireObject, jsonRPC: Bool) {
        var reply: WireObject = ["id": id, "result": result]
        if jsonRPC { reply["jsonrpc"] = "2.0" }
        try? write(reply)
    }

    func reject(_ id: Any, jsonRPC: Bool) {
        var reply: WireObject = ["id": id, "error": ["code": -32601, "message": "Manta does not support this request."]]
        if jsonRPC { reply["jsonrpc"] = "2.0" }
        try? write(reply)
    }

    func close() {
        writeLock.withLock {
            open = false
            try? input.fileHandleForWriting.close()
        }
        errors.fileHandleForReading.readabilityHandler = nil
    }

    func cancelWith(_ message: WireObject) {
        cancellationLock.withLock { cancellationMessage = message }
    }

    func requestCancellation() -> Bool {
        guard let message = cancellationLock.withLock({ cancellationMessage }) else { return false }
        do {
            try write(message)
            return true
        } catch {
            return false
        }
    }

    func read(until deadline: Date? = nil) throws -> WireObject {
        while true {
            if let newline = buffer.firstIndex(of: 10) {
                let bytes = buffer.prefix(upTo: newline)
                buffer.removeSubrange(...newline)
                if let message = (try? JSONSerialization.jsonObject(with: Data(bytes))) as? WireObject {
                    return message
                }
                continue
            }
            let handle = output.fileHandleForReading
            if let deadline {
                let remaining = deadline.timeIntervalSinceNow
                guard remaining > 0 else { throw AgentFailure(message: "エージェントの応答がタイムアウトしました。") }
                var descriptor = pollfd(fd: handle.fileDescriptor, events: Int16(POLLIN), revents: 0)
                let ready = poll(&descriptor, 1, Int32(remaining * 1_000 + 1))
                if ready < 0 && errno == EINTR { continue }
                guard ready > 0 else { throw AgentFailure(message: "エージェントの応答がタイムアウトしました。") }
            }
            let bytes = handle.availableData
            guard !bytes.isEmpty else {
                let detail = stderrLock.withLock { String(decoding: stderr, as: UTF8.self) }
                throw AgentFailure(message: "エージェントとの接続が切れました。\n" + detail)
            }
            buffer.append(bytes)
            guard buffer.count < 16 * 1_024 * 1_024 else {
                throw AgentFailure(message: "エージェントが上限を超えるデータを返しました。")
            }
        }
    }

    func rpc(_ method: String, _ params: WireObject, jsonRPC: Bool, timeout: TimeInterval? = 30,
             receive: (WireObject) throws -> Void = { _ in }) throws -> WireObject {
        nextID += 1
        let id = nextID
        var request: WireObject = ["id": id, "method": method, "params": params]
        if jsonRPC { request["jsonrpc"] = "2.0" }
        try write(request)
        let deadline = timeout.map { Date().addingTimeInterval($0) }
        while true {
            let message = try read(until: deadline)
            guard message["method"] == nil, message["id"] as? Int == id else {
                try receive(message)
                continue
            }
            if let error = message["error"] as? WireObject {
                throw RPCFailure(method: method, message: str(error["message"]))
            }
            return dict(message["result"])
        }
    }
}

final class WireApproval: @unchecked Sendable {
    private let lock = NSLock()
    private var answered = false

    func reply(_ action: () -> Void) {
        let permitted = lock.withLock {
            if answered { return false }
            answered = true
            return true
        }
        if permitted { action() }
    }
}
