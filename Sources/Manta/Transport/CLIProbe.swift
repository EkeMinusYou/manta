import Darwin
import Foundation

enum CLIProbe {
  static func accountDirectory(_ account: Account, home: URL) throws -> URL {
    let directory = AgentRun.accountDirectory(account, home: home).standardizedFileURL
    let base = home.resolvingSymlinksInPath().standardizedFileURL
    let expected = AgentRun.accountDirectory(account, home: base).standardizedFileURL
    guard Library.valid(account.name), directory.resolvingSymlinksInPath() == expected,
      (try? directory.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
    else { throw MantaError("アカウントの保存先が無効です。") }
    return expected
  }

  static func withProcess<T>(
    _ process: Process, read: (DispatchSemaphore) throws -> T
  ) throws -> T {
    let terminated = DispatchSemaphore(value: 0)
    process.terminationHandler = { _ in terminated.signal() }
    do { try process.run() } catch {
      throw MantaError("CLI を起動できませんでした。")
    }
    defer {
      if process.isRunning {
        process.terminate()
        if terminated.wait(timeout: .now() + .milliseconds(250)) == .timedOut, process.isRunning {
          kill(process.processIdentifier, SIGKILL)
        }
      }
      process.waitUntilExit()
    }
    return try read(terminated)
  }
}
