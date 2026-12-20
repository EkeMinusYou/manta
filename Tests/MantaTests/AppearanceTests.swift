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
    let choices = DisplayPreferences.Width.allCases.map {
      ConversationLayout(width: 1680, preference: $0).columnWidth
    }
    #expect(choices.first == 790)
    #expect(choices.last == 1680)
    #expect(choices == choices.sorted())
    #expect(Set(choices).count == choices.count)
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
    value.width = .wide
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
