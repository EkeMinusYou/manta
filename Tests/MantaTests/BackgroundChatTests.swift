import AppKit
import SwiftUI
import Testing
@testable import Manta

// Run alone: MANTA_BACKGROUND_CHAT=1 swift test -c release --filter BackgroundChatTests
@MainActor
struct BackgroundChatTests {
  private func viewport(in view: NSView) -> TranscriptViewport? {
    if let scroll = view as? TranscriptViewport { return scroll }
    for child in view.subviews {
      if let result = viewport(in: child) { return result }
    }
    return nil
  }

  private func report(_ label: String, _ values: [Double]) {
    let sorted = values.sorted()
    guard let worst = sorted.last else { return }
    let p95 = sorted[Int(Double(sorted.count - 1) * 0.95)]
    print(String(format: "CHAT %@ n=%d median=%.2fms p95=%.2fms max=%.2fms over16ms=%d",
                 label, sorted.count, sorted[sorted.count / 2], p95, worst,
                 sorted.filter { $0 > 1000 / 60 }.count))
  }

  @Test(.enabled(if: ProcessInfo.processInfo.environment["MANTA_BACKGROUND_CHAT"] == "1"))
  func scrollOffscreen() async throws {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    try #require(app.activationPolicy() == .prohibited)
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let owner = Store(home: root, executable: { _ in nil })
    let primary = owner.mainBotID
    let other = try #require(owner.addBot("Sample", open: false))
    let start = Date(timeIntervalSince1970: 1_700_000_000)
    for id in [primary, other.id] {
      let history = try owner.history(id)
      let attachments = owner.folder(id).appendingPathComponent("attachments")
      try FileManager.default.createDirectory(at: attachments, withIntermediateDirectories: true)
      try MessageImageTests.makePNG(at: attachments.appendingPathComponent("example.png"))
      try history.transaction {
        for i in 0..<240 {
          let question = i.isMultiple(of: 2)
          var text = question ? "確認依頼 \(i)" : "確認結果 \(i)\n\n**処理を完了**しました。"
          if i % 8 == 3 { text += "\n\n```swift\nlet value = \(i)\n```" }
          if i % 12 == 5 { text += "\n\n![Sample](attachments/example.png)" }
          if i % 8 == 7 { text += String(repeating: "\n\n長い返信の表示と折り返しを確認します。", count: 8) }
          try history.append(Message(date: start.addingTimeInterval(Double(i)),
                                     role: question ? "user" : "assistant", text: text))
        }
      }
    }
    let store = Store(home: root, runtime: RuntimeSocket(root: root), executable: { _ in nil })
    store.reflect(RuntimeState(owner))
    let frame = CGRect(x: 0, y: 0, width: 1060, height: 720)
    let host = NSHostingView(rootView: ContentView().environmentObject(store)
      .environmentObject(store.scheduler).environmentObject(store.services)
      .mantaStyle(store.appearance).frame(width: frame.width, height: frame.height))
    let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
    defer { window.contentView = nil }
    window.contentView = host
    host.frame = frame
    host.layoutSubtreeIfNeeded()
    try await Task.sleep(for: .milliseconds(80))
    host.layoutSubtreeIfNeeded()
    let scroll = try #require(viewport(in: host))
    let document = try #require(scroll.documentView)
    let clip = scroll.contentView
    try #require(!window.isVisible && !window.isKeyWindow && !app.isActive)
    try #require(document.frame.height > clip.bounds.height)
    let initial = store.messages.count
    var maxDrift: CGFloat = 0
    var comparisons = 0
    var paints = [Double]()
    var peakRows = 0
    var gaps = 0
    let bitmap = try #require(scroll.bitmapImageRepForCachingDisplay(in: scroll.bounds))
    for step in [-32, -140, 140, 32] {
      var timings = [Double]()
      for tick in 0..<72 {
        let before = clip.bounds
        let delta = min(document.frame.height - before.maxY, max(-before.minY, CGFloat(step)))
        let prior = document.subviews.filter { $0.frame.intersects(before) }.map { ($0, $0.frame.minY - before.minY) }
        let started = CACurrentMediaTime()
        clip.scroll(to: CGPoint(x: 0, y: before.minY + delta))
        scroll.reflectScrolledClipView(clip)
        host.layoutSubtreeIfNeeded()
        timings.append((CACurrentMediaTime() - started) * 1000)
        if tick.isMultiple(of: 8) {
          let paint = CACurrentMediaTime()
          scroll.cacheDisplay(in: scroll.bounds, to: bitmap)
          paints.append((CACurrentMediaTime() - paint) * 1000)
        }
        try await Task.sleep(for: .milliseconds(8))
        host.layoutSubtreeIfNeeded()
        let after = clip.bounds
        peakRows = max(peakRows, document.subviews.count)
        if !document.subviews.contains(where: { $0.frame.intersects(after) }) { gaps += 1 }
        if let (view, y) = prior.first(where: { $0.0.superview === document && $0.0.frame.intersects(after) }) {
          comparisons += 1
          maxDrift = max(maxDrift, abs(view.frame.minY - after.minY - (y - delta)))
        }
      }
      report("layout step=\(step)", timings)
    }
    report("offscreen raster", paints)
    print("CHAT initial=\(initial) final=\(store.messages.count) peakRows=\(peakRows) gaps=\(gaps) anchors=\(comparisons) drift=\(maxDrift)pt")
    #expect(store.messages.count > initial)
    #expect(comparisons > 260)
    #expect(maxDrift <= 1)
    #expect(gaps == 0)
    #expect(abs(document.frame.height - clip.bounds.maxY) <= 1)
    var previous = scroll
    var switches = [Double]()
    for i in 0..<12 {
      let target = i.isMultiple(of: 2) ? other.id : primary
      let began = CACurrentMediaTime()
      store.openBotChat(target, push: false)
      host.layoutSubtreeIfNeeded()
      let next = try #require(viewport(in: host))
      switches.append((CACurrentMediaTime() - began) * 1000)
      #expect(next !== previous)
      previous = next
      #expect(store.selected == target)
      #expect(next.documentView?.subviews.isEmpty == false)
      try await Task.sleep(for: .milliseconds(24))
      try #require(!window.isVisible && !window.isKeyWindow && !app.isActive)
    }
    report("switch and layout", switches)
  }
}
