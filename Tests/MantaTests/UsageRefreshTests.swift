import Foundation
import Testing

@testable import Manta

@MainActor
struct UsageRefreshTests {
  private let root = FileManager.default.temporaryDirectory.appendingPathComponent(
    UUID().uuidString)
  private let personal = Account(provider: .codex, name: "personal")
  private let work = Account(provider: .codex, name: "work")
  private let claude = Account(provider: .claude, name: "work")
  private let go = Account(provider: .go, name: "console")
  private let agy = Account(provider: .agy, name: "test")

  private func makeStore(_ reader: @escaping UsageReader) throws -> Store {
    let store = Store(
      home: root, readUsage: reader, executable: { _ in URL(fileURLWithPath: "/example/agent") })
    let accounts = [personal, work, claude, go, agy]
    for account in accounts {
      try FileManager.default.createDirectory(
        at: AgentRun.accountDirectory(account, home: root),
        withIntermediateDirectories: true)
    }
    let bot = Bot(
      id: "a", name: "ミナ", allowed: [go.id, personal.id, claude.id],
      main: Choice(accountID: personal.id), worker: Choice(accountID: claude.id))
    let other = Bot(id: "b", name: "ソラ", allowed: [work.id], main: Choice(accountID: work.id))
    var library = Library(bots: [bot, other], accounts: accounts)
    _ = try library.prepareMainBot()
    store.library = library
    store.selected = bot.id
    return store
  }

  @Test func mainBotRefreshUsesOnlyItsAllowedAccounts() async throws {
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try makeStore { account, _, _ in
      #expect(account.name == "work")
      return UsageReading(windows: [UsageWindow(id: "test", label: "5時間", usedPercent: 37)])
    }
    store.navigate(.dashboard)
    await store.refreshUsage()
    #expect(store.usage.accounts.isEmpty)
    #expect(store.setChatChoice(Choice(accountID: work.id, model: "fixture", mode: "read-only")))
    await store.refreshUsage()
    #expect(Set(store.usage.accounts.keys) == [work.id])
    #expect(store.usage.accounts[work.id]?.reading.windows.first?.usedPercent == 37)
    #expect(store.setMainBot("a"))
    #expect(store.selected == "a")
    #expect(store.usageAccounts == [personal, claude, go])
    store.navigate(.requests)
    #expect(store.usageAccounts.isEmpty)
  }

  @Test func asksOnlyPermittedAccountsAndPrioritizesMainAndWorker() async throws {
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try makeStore { account, home, _ in
      let marker = AgentRun.accountDirectory(account, home: home).appendingPathComponent("called")
      let repeatRead = FileManager.default.fileExists(atPath: marker.path)
      try Data().write(to: marker)
      return UsageReading(windows: [
        UsageWindow(id: "test", label: "5時間", usedPercent: repeatRead ? 55 : 25)
      ])
    }
    #expect(store.usageAccounts == [personal, claude, go])
    await store.refreshUsage()
    await store.refreshUsage()
    await store.refreshUsage(accountID: work.id, force: true)
    #expect(Set(store.usage.accounts.keys) == [personal.id, claude.id, go.id])
    #expect(store.usage.accounts[personal.id]?.reading.windows.first?.usedPercent == 25)
    #expect(store.usage.accounts[claude.id]?.reading.windows.first?.usedPercent == 25)
    await store.refreshUsage(accountID: claude.id, force: true)
    #expect(store.usage.accounts[claude.id]?.reading.windows.first?.usedPercent == 55)
    for account in [work, agy] {
      let folder = AgentRun.accountDirectory(account, home: root)
      #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path).isEmpty)
    }
    await store.refreshUsage(accountID: personal.id, force: true)
    #expect(store.usage.accounts[personal.id]?.reading.windows.first?.usedPercent == 55)
    #expect(store.usage.accounts[go.id]?.reading.windows.first?.usedPercent == 25)
    store.selected = "b"
    #expect(store.usageAccounts == [work])
    await store.refreshUsage()
    #expect(store.usage.accounts[work.id]?.reading.windows.first?.usedPercent == 25)
  }

  @Test func missingSignInOrInvalidDirectoryNeverStartsAReader() async throws {
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try makeStore { _, _, _ in
      Issue.record("A reader must not start before validation")
      return UsageReading()
    }
    store.library.bots[0].allowed = [agy.id, go.id]
    let folder = AgentRun.accountDirectory(go, home: root)
    try FileManager.default.removeItem(at: folder)
    try FileManager.default.createSymbolicLink(at: folder, withDestinationURL: root)
    await store.refreshUsage()
    #expect(Set(store.usage.accounts.keys) == [agy.id, go.id])
    for entry in store.usage.accounts.values {
      guard case .unavailable = entry.state else {
        Issue.record("Missing sign-in and invalid folders should be unavailable")
        continue
      }
      #expect(entry.reading.windows.isEmpty)
    }
    let agyHome = AgentRun.accountDirectory(agy, home: root)
    #expect(try FileManager.default.contentsOfDirectory(atPath: agyHome.path).isEmpty)
  }

  @Test func permissionsRevokedDuringReadDiscardTheResult() async throws {
    defer { try? FileManager.default.removeItem(at: root) }
    let gate = DispatchSemaphore(value: 0)
    let (started, signal) = AsyncStream<Void>.makeStream()
    let store = try makeStore { _, _, _ in
      signal.yield()
      guard gate.wait(timeout: .now() + 30) == .success else {
        throw MantaError("権限の変更が完了しませんでした。")
      }
      return UsageReading(windows: [UsageWindow(id: "test", label: "5時間", usedPercent: 11)])
    }
    let refresh = Task {
      defer { signal.finish() }
      await store.refreshUsage(accountID: personal.id)
    }
    var iterator = started.makeAsyncIterator()
    _ = await iterator.next()
    #expect(store.usage.accounts[personal.id]?.loading == true)
    store.library.bots[0].allowed.removeAll()
    gate.signal()
    await refresh.value
    #expect(store.usage.accounts[personal.id] == nil)
  }
}
