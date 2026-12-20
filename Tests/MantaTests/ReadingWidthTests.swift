import Foundation
import Testing

@testable import Manta

@MainActor
struct ReadingWidthTests {
  @Test func dragPreviewsAndCommitsOnlyTheWidth() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    store.setReadingWidth(.narrow)
    store.editReadingWidth(true)
    for position in 1...72 { store.setReadingWidth(.init(position: position)) }
    #expect(store.readingWidth.position == 72)
    #expect(try DisplayPreferences.load(home).width == .narrow)
    var appearance = store.appearance
    appearance.uiScale = 110
    store.setAppearance(appearance)
    store.editReadingWidth(false)
    let restored = Store(home: home)
    #expect(restored.readingWidth.position == 72)
    #expect(restored.appearance.uiScale == 110)
    #expect(store.error == nil)
  }

  @Test func failedSaveRestoresPersistentValue() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    try Data().write(to: home)
    store.editReadingWidth(true)
    store.setReadingWidth(.wide)
    #expect(store.error == nil)
    store.editReadingWidth(false)
    #expect(store.error != nil)
    #expect(store.readingWidth == .standard)
  }
}
