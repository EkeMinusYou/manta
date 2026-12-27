import Foundation
import Testing
@testable import Manta

@MainActor
struct PerformanceTests {
  // Run in isolation using MANTA_BENCHMARK=1 swift test -c release --filter PerformanceTests
  @Test(.enabled(if: ProcessInfo.processInfo.environment["MANTA_BENCHMARK"] == "1"))
  func repeatDisplayWork() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let bot = store.selected
    store.library.receipts = (0..<1000).map { i in
      WorkReceipt(id: "task-\(i)", botID: bot, botName: "Sample", choice: Choice(),
                  createdAt: Date(timeIntervalSince1970: Double(i)), origin: "message-\(i)",
                  title: "テスト用のタスク \(i)", outcome: .completed)
    }
    let texts = (0..<80).map { i in
      "## 調査結果 \(i)\n\n**確認済み** の内容です。\n- コードは `example.swift` を参照。\n- 詳細は [資料](https://example.org/\(i)) から開けます。"
    }
    func measure(_ label: String, _ operation: () throws -> Int) rethrows {
      let warmup = try operation()
      var samples = [Double]()
      var total = 0
      for _ in 0..<21 {
        let start = DispatchTime.now().uptimeNanoseconds
        total += try autoreleasepool(invoking: operation)
        samples.append(Double(DispatchTime.now().uptimeNanoseconds - start) / 1e6)
      }
      print("BENCH \(label) median_ms=\(samples.sorted()[10]) first=\(warmup) total=\(total)")
    }
    measure("tasks") { store.visibleTasks.count + store.workItems.count }
    measure("markdown") {
      var count = 0
      for text in texts {
        for block in store.renderCache.blocks(text, showsImages: true) {
          if case .text(let value) = block {
            count += store.renderCache.attributedText(value, style: .body, display: store.appearance).length
          }
        }
      }
      return count
    }
    var turn = Turn(botID: bot, jobID: nil, scheduled: nil)
    turn.output = String(repeating: "応答の途中です。", count: 1000)
    store.turns[bot] = turn
    let known = RuntimeVersions(store)
    try measure("stream") {
      try PropertyListEncoder().encode(RuntimeState(store, known: known)).count
    }
  }

  @Test func displayCacheUsesExactTextModeAndTypography() {
    let cache = MessageRenderCache()
    let image = "![image](attachments/example.png)"
    #expect(cache.blocks(image, showsImages: false) == [.text(image)])
    #expect(cache.blocks(image, showsImages: true) != [.text(image)])
    #expect(cache.blocks("# Title", preserveProse: true, showsImages: true) == [.text("# Title")])
    #expect(cache.blocks("# Title", showsImages: true) == [.heading("Title")])
    var settings = DisplayPreferences()
    let normal = cache.attributedText("**text**", style: .body, display: settings)
    let heading = cache.attributedText("**text**", style: .heading, display: settings)
    #expect(!normal.isEqual(to: heading))
    settings.fontSize += 4
    let larger = cache.attributedText("**text**", style: .body, display: settings)
    #expect(!normal.isEqual(to: larger))
    for value in ["é", "e\u{301}"] {
      let parsed = cache.attributedText(value, style: .body, display: settings)
      #expect(parsed.length == value.utf16.count)
    }
  }

  @Test func streamingOnlySendsChangedWorkAndPreservesTheIndex() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let owner = Store(home: root)
    let mirror = Store(home: root, runtime: RuntimeSocket(root: root))
    let bot = owner.selected
    owner.turns[bot] = Turn(botID: bot, jobID: nil, scheduled: nil)
    mirror.reflect(RuntimeState(owner))
    let index = mirror.work
    let version = try #require(mirror.receivedVersions)
    owner.turns[bot]?.appendOutput("進捗")
    let delta = RuntimeState(owner, known: version)
    #expect(delta.library == nil && delta.schedule == nil && delta.pending == nil)
    let data = try PropertyListEncoder().encode(delta)
    mirror.reflect(try PropertyListDecoder().decode(RuntimeState.self, from: data))
    #expect(mirror.work === index)
    #expect(mirror.streaming == "進捗")
    owner.library.receipts = [
      WorkReceipt(id: WorkItem.key(bot, "a"), botID: bot, botName: "Sample", choice: Choice(),
                  createdAt: Date(), origin: "a", title: "saved", outcome: .completed)
    ]
    mirror.reflect(RuntimeState(owner, known: mirror.receivedVersions))
    #expect(mirror.work !== index)
    #expect(mirror.work.savedTask(bot: bot, request: "a") == WorkItem.key(bot, "a"))
    #expect(mirror.work.savedTask(bot: "other", request: "a") == nil)
    let updated = mirror.work
    let entry = Automation(botID: bot, name: "test", prompt: "sample")
    #expect(owner.scheduler.save(entry))
    let schedule = RuntimeState(owner, known: mirror.receivedVersions)
    #expect(schedule.library == nil && schedule.schedule != nil)
    mirror.reflect(schedule)
    #expect(mirror.work !== updated)
    #expect(mirror.scheduler.automations.first?.id == entry.id)
    #expect(RuntimeState(owner).library != nil)
    let restarted = Store(home: root)
    #expect(RuntimeState(restarted, known: version).library != nil)
  }
}
