import AppKit
import Testing

@testable import Manta

@MainActor
struct InterfaceZoomTests {
  @Test func shortcutsRespectModifiersAndKeyboardLayouts() {
    for key in ["+", "＋", "="] {
      #expect(InterfaceZoom.shortcut(key, flags: .control) == .increase)
    }
    #expect(InterfaceZoom.shortcut("+", flags: [.control, .shift]) == .increase)
    #expect(InterfaceZoom.shortcut("-", flags: [.control, .numericPad]) == .decrease)
    #expect(InterfaceZoom.shortcut("0", flags: [.control, .capsLock]) == .reset)
    #expect(InterfaceZoom.shortcut("=", flags: .command) == nil)
    #expect(InterfaceZoom.shortcut("+", flags: [.option, .control]) == nil)
    #expect(InterfaceZoom.shortcut("-", flags: []) == nil)
    #expect(InterfaceZoom.shortcut("a", flags: .control) == nil)
  }

  @Test func zoomIsBoundedAndIndependentOfFontPreferences() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home, executable: { _ in nil })
    var preferences = store.appearance
    preferences.uiScale = 115
    preferences.fontSize = 21
    preferences.codeSize = 17
    store.setAppearance(preferences)
    store.zoom(.increase)
    #expect(store.appearance.zoomFactor == 1.1)
    for _ in 0..<12 { store.zoom(.increase) }
    #expect(store.appearance.zoomPercent == 140)
    for _ in 0..<12 { store.zoom(.decrease) }
    #expect(try DisplayPreferences.load(home).zoomPercent == 80)
    store.zoom(.reset)
    #expect(store.appearance == preferences)
    #expect(try DisplayPreferences.load(home) == preferences)
  }

  @Test func olderSettingsDefaultToStandardZoom() throws {
    let old = try JSONDecoder().decode(DisplayPreferences.self, from: Data(#"{"uiScale":110}"#.utf8))
    #expect(old.zoomPercent == 100 && old.uiScale == 110)
    let invalid = try JSONDecoder().decode(DisplayPreferences.self, from: Data(#"{"zoomPercent":0}"#.utf8))
    #expect(invalid.zoomPercent == 80)
  }
}
