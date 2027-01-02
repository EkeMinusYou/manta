import Foundation

// Headless client for check-runtime.sh. Never opens a window or the user's profile.
@main @MainActor
enum RuntimeProbe {
  static func main() async throws {
    let args = CommandLine.arguments
    let base = URL(fileURLWithPath: ProcessInfo.processInfo.environment["MANTA_TEST_ROOT"]!)
    let root = base.appendingPathComponent("home")
    if args[1] == "initialize" {
      let process = Process()
      process.executableURL = URL(fileURLWithPath: args[2])
      process.arguments = CodexAuthentication.arguments(linked: false)
      process.currentDirectoryURL = base
      process.environment = [
        "PATH": Workspace.searchPath, "HOME": base.path, "CODEX_HOME": base.path,
      ]
      let wire = AgentWire(process: process)
      try process.run()
      defer {
        wire.close()
        if process.isRunning { process.terminate() }
      }
      try CodexAuthentication.initialize(wire, authentication: nil)
      let account = Account(provider: .codex, name: "catalog")
      try FileManager.default.createDirectory(at: AgentRun.accountDirectory(account, home: base),
                                              withIntermediateDirectories: true)
      let models = try ModelCatalog.read(account, home: base, executable: URL(fileURLWithPath: args[2]))
      print("Initialized the installed Codex CLI and listed \(models.count) models with an empty account.")
      return
    }
    if args[1] == "--manta-runtime" {
      try RuntimeHost.run(root: root, source: URL(fileURLWithPath: args[2]), skills: nil)
    }
    let socket = RuntimeSocket(root: root)
    let profiles = ProfileController(root: root, runtime: socket)
    guard let store = profiles.active else { throw MantaError(profiles.error ?? "No profile") }
    let pid = try socket.exchange(RuntimeRequest(operation: .poll)).pid
    let pidFile = root.appendingPathComponent("pid")
    if args[1] == "start" {
      try String(pid).write(to: pidFile, atomically: true, encoding: .utf8)
      let account = Account(provider: .codex, name: "fixture")
      store.addAccount(account)
      guard store.setChatChoice(account.chatDefault) else {
        throw MantaError(store.error ?? "Account")
      }
      guard let bot = store.mainBot else { throw MantaError("Missing main bot") }
      var selected = bot.main
      selected.model = "gpt-5.4"
      selected.effort = "high"
      guard store.changeAgent(store.agentChange(bot, role: .conversation, choice: selected)),
        store.mainBot?.main == selected, store.mainBot?.workerChoice == selected
      else { throw MantaError(store.error ?? "Agent selection") }
      guard var other = store.addBot("Memory fixture", open: false), other.upkeepDays == 1,
        try store.history(other.id).inferenceEnabled() else { throw MantaError("Memory defaults") }
      other.upkeepDays = 0
      guard store.saveBot(other, inference: false) else { throw MantaError(store.error ?? "Memory settings") }
      store.draft = "fixture"
      store.send()
      guard store.busy else { throw MantaError(store.error ?? "Turn did not start") }
      kill(getpid(), SIGKILL)
    }
    guard String(pid) == (try String(contentsOf: pidFile, encoding: .utf8)) else {
      throw MantaError("Runtime was replaced")
    }
    if args[1] == "result" {
      let calls = try store.history(store.selected).usageCalls(accounts: store.usageAccounts, since: .distantPast)
      guard calls.count == 1, calls.first?.samples.first?.tokens.total == 108,
        calls.first?.samples.first?.cost != nil else { throw MantaError("Usage after reconnect") }
      guard let other = store.bots.first(where: { $0.name == "Memory fixture" }),
        other.upkeepDays == 0, try !store.history(other.id).inferenceEnabled(),
        let main = store.mainBot, main.upkeepDays == 1, try store.history(main.id).inferenceEnabled()
      else { throw MantaError("Memory settings changed after reconnect") }
    }
    if args[1] == "schedule" {
      let folder = base.appendingPathComponent("work", isDirectory: true)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
      let project = Project(folder: folder)
      guard var bot = store.bot else { throw MantaError("Missing bot") }
      bot.projectIDs = [project.id]
      guard store.saveBot(bot, adding: [project]) else {
        throw MantaError(store.error ?? "Assignment")
      }
      store.navigate(.schedules)
      let entry = Automation(
        botID: bot.id, name: "test", prompt: "scheduled worker",
        project: project, startsAt: Date().addingTimeInterval(-120))
      guard store.saveSchedule(entry) else { throw MantaError(store.error ?? "Schedule") }
      return
    }
    if args[1] == "worker" {
      guard store.scheduler.runs.count == 1, store.scheduler.runs.first?.outcome == .completed,
        store.jobs.count == 1, store.jobs.first?.status == "完了", store.jobs.first?.choice.effort == "high"
      else {
        throw MantaError(store.scheduler.runs.first?.result ?? "Worker did not finish")
      }
      return
    }
    for _ in 0..<100 {
      await profiles.pollRuntime()
      if args[1] == "pending", store.busy, !store.pending.isEmpty { return }
      if args[1] == "approve", let item = store.pending.first {
        guard store.busy else { throw MantaError("Missing turn") }
        store.answer(item, 0)
        guard store.pending.isEmpty else { throw MantaError(store.error ?? "Approval") }
        return
      }
      if args[1] == "result", !store.busy, store.messages.last?.text == "done",
        store.messages.filter({ $0.role == "user" }).count == 1
      {
        return
      }
      try await Task.sleep(for: .milliseconds(100))
    }
    throw MantaError(store.error ?? "Missing expected state: \(store.messages.map(\.text))")
  }
}
