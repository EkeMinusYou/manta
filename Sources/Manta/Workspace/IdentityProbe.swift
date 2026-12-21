import Darwin
import Foundation

enum IdentityProbe {
    static func read(_ process: Process, seconds: Int = 5, mergeErrors: Bool = false) throws -> (Data, Int32) {
        let failure = WorkspaceError("CLI の認証を確認できませんでした。")
        let timeout = WorkspaceError("CLI の認証確認がタイムアウトしました。")
        let pipe = Pipe()
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = pipe
        process.standardError = mergeErrors ? pipe : FileHandle.nullDevice
        let exited = DispatchSemaphore(value: 0)
        process.terminationHandler = { _ in exited.signal() }
        let deadline = DispatchTime.now() + .seconds(seconds)
        do { try process.run() } catch { throw failure }
        defer {
            if process.isRunning {
                process.terminate()
                if exited.wait(timeout: .now() + .milliseconds(200)) == .timedOut, process.isRunning {
                    kill(process.processIdentifier, SIGKILL)
                    _ = exited.wait(timeout: .now() + .milliseconds(200))
                }
            }
        }

        let fd = pipe.fileHandleForReading.fileDescriptor
        var result = Data()
        var chunk = [UInt8](repeating: 0, count: 4096)
        while true {
            let now = DispatchTime.now().uptimeNanoseconds
            guard now < deadline.uptimeNanoseconds else { throw timeout }
            let milliseconds = (deadline.uptimeNanoseconds - now) / 1_000_000 + 1
            var descriptor = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
            let ready = poll(&descriptor, 1, Int32(milliseconds))
            if ready < 0 && errno == EINTR { continue }
            guard ready != 0 else { throw timeout }
            guard ready > 0 else { throw failure }
            let count = Darwin.read(fd, &chunk, chunk.count)
            if count < 0 && errno == EINTR { continue }
            guard count >= 0 else { throw failure }
            if count == 0 { break }
            result.append(contentsOf: chunk.prefix(count))
            guard result.count <= 1_048_576 else { throw failure }
        }
        guard exited.wait(timeout: deadline) == .success else { throw timeout }
        guard process.terminationReason == .exit else { throw failure }
        return (result, process.terminationStatus)
    }
}
