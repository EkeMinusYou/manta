import Foundation
import Testing

@testable import Manta

@MainActor
struct AppearanceTests {
  @Test func longPastesCanFoldWhileNormalRequestsStayOpen() {
    #expect(!UserMessageBubble.canFold("前回の文言でお願いします。"))
    #expect(!UserMessageBubble.canFold(String(repeating: "確認", count: 180)))
    #expect(UserMessageBubble.canFold(String(repeating: "log entry\n", count: 40)))
    #expect(UserMessageBubble.canFold(String(repeating: "詳細", count: 900)))
  }

  @Test func conversationSharesTheAvailableSpaceWithBothPanels() throws {
    let original = try JSONDecoder().decode(
      DisplayPreferences.self, from: Data(#"{"width":"standard"}"#.utf8))
    let compact = ConversationLayout(width: 520, preference: original.width)
    let inspector = ConversationLayout(width: 700, preference: original.width)
    let desktop = ConversationLayout(width: 1680, preference: original.width)
    let monitor = ConversationLayout(width: 2740, preference: original.width)
    #expect(compact.columnWidth == 520)
    #expect(compact.bubbleWidth < compact.columnWidth - 100)
    #expect(inspector.columnWidth == 700)
    #expect(inspector.bubbleWidth == 466)
    #expect(desktop.columnWidth > 1400)
    #expect(desktop.bubbleWidth > 1000)
    #expect(monitor.columnWidth > 2200)
    #expect(monitor.bubbleWidth > 1600)
    #expect(monitor.bubbleWidth < monitor.columnWidth)
    let choices = DisplayPreferences.Width.presets.map {
      ConversationLayout(width: 1680, preference: $0).columnWidth
    }
    #expect(choices.first == 790)
    #expect(choices.last == 1680)
    #expect(choices == choices.sorted())
    #expect(Set(choices).count == choices.count)
  }

  @Test func namedReadingWidthsRetainTheirSavedValuesAndGeometry() throws {
    let cases: [(name: String, width: DisplayPreferences.Width, column: CGFloat, bubble: CGFloat)] = [
      ("narrow", .narrow, 790, 466),
      ("standard", .standard, 1524, 1069),
      ("wide", .wide, 1618, 1316),
      ("full", .full, 1680, 1555),
    ]
    for entry in cases {
      let data = Data("{\"width\":\"\(entry.name)\"}".utf8)
      let preferences = try JSONDecoder().decode(DisplayPreferences.self, from: data)
      #expect(preferences.width == entry.width)
      let encoded = try JSONEncoder().encode(preferences)
      let payload = try #require(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
      #expect(payload["width"] as? String == entry.name)
      let layout = ConversationLayout(width: 1680, preference: preferences.width)
      #expect(layout.columnWidth == entry.column)
      #expect(layout.bubbleWidth == entry.bubble)
    }
  }

  @Test func readingWidthsChangeGraduallyAndFitTheConversationArea() {
    let midpoint = DisplayPreferences.Width(position: 72)
    let desktop = ConversationLayout(width: 1680, preference: midpoint)
    #expect(desktop.columnWidth == 1157)
    #expect(desktop.bubbleWidth == 768)
    let monitor = ConversationLayout(width: 2740, preference: midpoint)
    #expect(monitor.columnWidth == 1581)
    #expect(monitor.bubbleWidth == 1079)
    for viewport: CGFloat in [0, 480.5, 620, 700.25, 790.1, 900, 1040.5, 1680, 2740.75] {
      let widths = DisplayPreferences.Width.range.map {
        ConversationLayout(width: viewport, preference: .init(position: $0))
      }
      #expect(widths.last?.columnWidth == viewport)
      #expect(widths.allSatisfy {
        $0.columnWidth <= viewport && $0.bubbleWidth <= max(0, $0.columnWidth - 125)
      })
      #expect(zip(widths, widths.dropFirst()).allSatisfy { left, right in
        left.columnWidth <= right.columnWidth && left.bubbleWidth <= right.bubbleWidth
      })
    }
  }

  @Test func readingWidthClampsNumericPositionsAndIgnoresMalformedValues() throws {
    #expect(DisplayPreferences.Width(position: Int.min) == .narrow)
    #expect(DisplayPreferences.Width(position: Int.max) == .full)
    let decoder = JSONDecoder()
    let lower = try decoder.decode(DisplayPreferences.self, from: Data(#"{"width":-1}"#.utf8))
    let upper = try decoder.decode(DisplayPreferences.self, from: Data(#"{"width":901}"#.utf8))
    #expect(lower.width == .narrow)
    #expect(upper.width == .full)
    for value in [#"{"position":72}"#, #""future""#, "1.25", "true", "null"] {
      let data = Data("{\"theme\":\"dark\",\"width\":\(value)}".utf8)
      let preferences = try decoder.decode(DisplayPreferences.self, from: data)
      #expect(preferences.theme == .dark)
      #expect(preferences.width == .standard)
    }
  }

  @Test func preferencesPersistAcrossBotsAndResetWithoutChangingTheirSettings() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    store.addBot("ミナ")
    store.addBot("ハル")
    let library = home.appendingPathComponent("native.json")
    let original = try Data(contentsOf: library)
    var value = store.appearance
    #expect(value.theme == .system)
    #expect(value.fontSize == 16)
    #expect(value.sidebarWidth == 240)
    value.theme = .dark
    value.accent = .violet
    value.appFont = "Hiragino Sans"
    value.uiScale = 110
    value.font = "Hiragino Mincho ProN"
    value.codeFont = "Menlo"
    value.fontSize = 20
    value.codeSize = 16
    value.lineHeight = 190
    value.contrast = 125
    value.width = .init(position: 72)
    value.spacing = .compact
    value.sidebar = .tinted
    value.sidebarColor = .blue
    value.sidebarStrength = 20
    value.sidebarWidth = 280
    value.showsTitle = false
    value.showsStatus = false
    value.reduceEffects = true
    store.setAppearance(value)
    store.selected = store.bots[0].id
    #expect(store.appearance == value)
    let restored = Store(home: home)
    #expect(restored.appearance == value)
    let encoded = try Data(contentsOf: home.appendingPathComponent("appearance.json"))
    let payload = try #require(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
    #expect(payload["width"] as? Int == 72)
    restored.setAppearance(DisplayPreferences())
    #expect(Store(home: home).appearance == DisplayPreferences())
    #expect(try Data(contentsOf: library) == original)
  }

  @Test func partialAndOutOfRangeSettingsKeepValidFields() throws {
    let json =
      #"{"theme":"light","accent":"future","fontSize":999,"lineHeight":0,"codeSize":-9,"sidebarWidth":999,"uiScale":"broken","showsTitle":false}"#
    let settings = try JSONDecoder().decode(DisplayPreferences.self, from: Data(json.utf8))
    #expect(settings.theme == .light)
    #expect(settings.accent == .teal)
    #expect(settings.fontSize == 28)
    #expect(settings.lineHeight == 120)
    #expect(settings.codeSize == 10)
    #expect(settings.sidebarWidth == 320)
    #expect(settings.uiScale == 100)
    #expect(!settings.showsTitle)
  }

  @Test func reducingEffectsRetainsTheChosenMaterialAndTint() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    var settings = store.appearance
    settings.sidebar = .translucent
    settings.material = .menu
    settings.sidebarColor = .rose
    settings.sidebarStrength = 30
    settings.reduceEffects = true
    store.setAppearance(settings)
    let reopened = Store(home: home)
    #expect(reopened.appearance == settings)
    settings.reduceEffects = false
    reopened.setAppearance(settings)
    #expect(Store(home: home).appearance == settings)
  }

  @Test func failedAppearanceSaveKeepsLastValueAndAllowsRetry() throws {
    let fm = FileManager.default
    let home = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: home) }
    let store = Store(home: home)
    let file = home.appendingPathComponent("appearance.json")
    try fm.createDirectory(at: file, withIntermediateDirectories: true)
    var value = store.appearance
    value.theme = .dark
    store.setAppearance(value)
    #expect(store.error != nil)
    #expect(store.appearance.theme == .system)
    try fm.removeItem(at: file)
    store.error = nil
    store.setAppearance(value)
    #expect(store.error == nil)
    #expect(Store(home: home).appearance.theme == .dark)
  }
}
