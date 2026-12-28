import Darwin
import Foundation

enum QuotaReader {
  static func read(_ account: Account, home: URL, executable: URL) throws -> UsageReading {
    if account.provider == .go, let link = account.link, !link.sharesOpenCode {
      throw MantaError("OpenCode Go の API キー連携では使用枠を取得できません。")
    }
    let directory = try accountDirectory(account, home: home)
    var environment = AgentRun.environment(account, home: home)
    if account.provider != .claude { environment["HOME"] = directory.path }
    environment["SSH_AUTH_SOCK"] = nil
    if account.provider != .codex {
      try account.link?.configure(account.provider, executable: executable, environment: &environment)
    }

    func command(_ arguments: [String]) -> Process {
      let process = Process()
      process.executableURL = executable
      process.arguments = arguments
      process.currentDirectoryURL = directory
      process.environment = environment
      process.standardError = FileHandle.nullDevice
      return process
    }

    switch account.provider {
    case .codex:
      let authentication = account.link.map { CodexAuthentication(source: $0.codexTokens) }
      let process = command(CodexAuthentication.arguments(linked: authentication != nil))
      let wire = AgentWire(process: process)
      defer { wire.close() }
      do {
        return try withProcess(process) { _ in
          try CodexAuthentication.initialize(wire, authentication: authentication, timeout: 5)
          return UsageReading.codex(
            try wire.rpc("account/rateLimits/read", [:], jsonRPC: false, timeout: 15) { message in
              _ = try authentication?.receive(message, wire: wire)
            })
        }
      } catch let error as CodexAuthentication.Failure {
        throw error
      } catch {
        throw MantaError("Codex の使用量を取得できませんでした。")
      }
    case .agy:
      let help = try output(command(["--help"]), timeout: 5)
      guard
        String(decoding: help, as: UTF8.self).split(separator: "\n").contains(where: {
          $0.split(whereSeparator: \.isWhitespace).first == "usage"
        })
      else {
        throw MantaError("使用量を表示するには Antigravity CLI 1.5.22 以降が必要です。")
      }
      return try agy(try output(command(["usage", "--json"]), timeout: 15))
    case .go:
      let reading = try go(
        try output(
          command(["api", "--standalone", "GET", "/api/experimental/usage/limits"]), timeout: 20))
      try account.link?.verifyOpenCode()
      return reading
    case .claude:
      environment["TZ"] = "UTC"
      environment["LANG"] = "en_US.UTF-8"
      environment["LC_ALL"] = "en_US.UTF-8"
      environment["DISABLE_AUTOUPDATER"] = "1"
      environment["DISABLE_TELEMETRY"] = "1"
      environment["DISABLE_ERROR_REPORTING"] = "1"
      let process = command([
        "--restricted", "--strict-mcp-config", "--settings", #"{"disableAllHooks":true}"#,
        "--tools", "", "--no-session-persistence", "--output-format", "json",
        "--max-turns", "0", "-p", "/usage",
      ])
      return try claude(output(process, timeout: 15))
    }
  }

  private static func accountDirectory(_ account: Account, home: URL) throws -> URL {
    let directory = AgentRun.accountDirectory(account, home: home).standardizedFileURL
    let base = home.resolvingSymlinksInPath().standardizedFileURL
    let expected = AgentRun.accountDirectory(account, home: base).standardizedFileURL
    guard Library.valid(account.name), directory.resolvingSymlinksInPath() == expected,
      (try? directory.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
    else { throw MantaError("使用量を確認するアカウントの保存先が無効です。") }
    return expected
  }

  private static func withProcess<T>(
    _ process: Process, read: (DispatchSemaphore) throws -> T
  ) throws -> T {
    let terminated = DispatchSemaphore(value: 0)
    process.terminationHandler = { _ in terminated.signal() }
    do { try process.run() } catch {
      throw MantaError("使用量を取得する CLI を起動できませんでした。")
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

  private static func output(_ process: Process, timeout: Int) throws -> Data {
    let pipe = Pipe()
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = pipe
    if process.arguments == ["--help"] {
      process.standardError = pipe
    }
    let deadline = DispatchTime.now() + .seconds(timeout)
    return try withProcess(process) { terminated in
      var buffer = Data()
      let handle = pipe.fileHandleForReading
      while true {
        let now = DispatchTime.now().uptimeNanoseconds
        guard now < deadline.uptimeNanoseconds else { throw timeoutError() }
        let milliseconds = (deadline.uptimeNanoseconds - now) / 1_000_000 + 1
        var descriptor = pollfd(fd: handle.fileDescriptor, events: Int16(POLLIN), revents: 0)
        let ready = poll(&descriptor, 1, Int32(milliseconds))
        if ready < 0 && errno == EINTR { continue }
        guard ready > 0 else { throw timeoutError() }
        let bytes = handle.availableData
        if bytes.isEmpty { break }
        buffer.append(bytes)
        guard buffer.count <= 1_048_576 else { throw invalidResponse() }
      }
      guard terminated.wait(timeout: deadline) == .success else { throw timeoutError() }
      guard process.terminationStatus == 0 else {
        throw MantaError("CLI から使用量を取得できませんでした。")
      }
      return buffer
    }
  }

  private static func timeoutError() -> MantaError {
    MantaError("使用量の取得がタイムアウトしました。")
  }

  private static func invalidResponse() -> MantaError {
    MantaError("CLI の使用量データを読み取れませんでした。")
  }

  private static func object(_ data: Data) -> WireObject? {
    (try? JSONSerialization.jsonObject(with: data)) as? WireObject
  }

  private static func go(_ data: Data) throws -> UsageReading {
    guard let payload = object(data), let response = payload["data"] else {
      throw invalidResponse()
    }
    let limits = dict(dict(response)["go"])
    let periods = [("rolling", "5時間"), ("weekly", "週間"), ("monthly", "月間")]
    let windows = periods.compactMap { key, label -> UsageWindow? in
      let window = dict(limits[key])
      let used = UsageReading.number(window["percent"])
      let limited = window["limited"] as? Bool == true || (used ?? 0) >= 100
      guard used != nil || limited else { return nil }
      let resetsAt = UsageReading.number(window["resetsAt"]).flatMap {
        UsageReading.timestamp($0 / 1_000)
      }
      return UsageWindow(
        id: key, label: label, usedPercent: used.map { min(100, $0) },
        resetsAt: resetsAt, limited: limited)
    }
    return UsageReading(windows: windows)
  }

  private static func agy(_ data: Data) throws -> UsageReading {
    func groups(_ value: WireObject) -> [WireObject]? {
      if let status = value["status"] as? String, status != "SUCCESS" { return nil }
      if let command = value["command"] as? WireObject {
        guard str(command["name"]) == "usage" else { return nil }
        return dict(command["data"])["groups"] as? [WireObject]
      }
      return value["groups"] as? [WireObject]
    }
    let payload =
      object(data).flatMap(groups)
      ?? data.split(separator: 10).lazy.compactMap {
        object(Data($0)).flatMap(groups)
      }.first
    guard let payload else { throw invalidResponse() }

    let fractionalTime = ISO8601DateFormatter()
    fractionalTime.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let wholeTime = ISO8601DateFormatter()
    var ids = Set<String>()
    let windows = payload.flatMap { pool -> [UsageWindow] in
      let group = str(pool["name"])
      guard !group.isEmpty, let buckets = pool["buckets"] as? [WireObject] else { return [] }
      return buckets.compactMap { bucket in
        let id = str(bucket["id"])
        guard !id.isEmpty, bucket["disabled"] as? Bool != true,
          let fraction = UsageReading.number(bucket["remaining_fraction"]), fraction <= 1,
          ids.insert("\(group)/\(id)").inserted
        else { return nil }
        let label: String
        switch str(bucket["window"]) {
        case "5h": label = "5時間"
        case "weekly": label = "週間"
        default:
          let name = str(bucket["name"])
          label = name.isEmpty ? id : name
        }
        let time = str(bucket["reset_time"])
        let date = fractionalTime.date(from: time) ?? wholeTime.date(from: time)
        return UsageWindow(
          id: "\(group)/\(id)", label: label, group: group,
          usedPercent: ((1 - fraction) * 1000).rounded() / 10,
          resetsAt: date.flatMap { $0.timeIntervalSince1970 > 0 ? $0 : nil },
          limited: fraction == 0)
      }
    }
    return UsageReading(windows: windows)
  }
}
