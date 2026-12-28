import Foundation
import Testing

@testable import Manta

struct PanelLayoutTests {
  @Test func settingsSharesVisibleWidthAndDragLimitsWithTheWindow() {
    var preferences = DisplayPreferences()
    preferences.sidebarWidth = 380
    preferences.inspectorWidth = 470
    for width: CGFloat in [740, 860, 1080, 1240, 1600] {
      for inspector in [false, true] {
        let window = PanelLayout(width: width, sidebarVisible: true, inspectorVisible: inspector,
                                 preferences: preferences)
        let settings = PanelLayout.settings(width: width, window: window, preferences: preferences)
        if window.sidebarCollapsed {
          #expect(settings.sidebar == min(380, width - 500))
          continue
        }
        #expect(settings.sidebar == window.sidebar)
        for change: CGFloat in [-180, -15, 85] {
          let drag = PanelLayout.Resize(side: .sidebar, initialWidth: settings.sidebar, translation: change)
          let resized = settings.applying(drag)
          #expect(resized.sidebar == window.applying(drag).sidebar)
          var saved = preferences
          saved.sidebarWidth = Int(resized.sidebar)
          let reopened = PanelLayout(width: width, sidebarVisible: true, inspectorVisible: inspector,
                                     preferences: saved)
          #expect(reopened.sidebar == resized.sidebar)
        }
      }
    }
    let hidden = PanelLayout(width: 1280, sidebarVisible: false, inspectorVisible: false, preferences: preferences)
    #expect(PanelLayout.settings(width: 1280, window: hidden, preferences: preferences).sidebar == 380)
    #expect(hidden.sidebar == 0)
  }

  @Test func defaultsKeepTheExistingPaneWidths() {
    let preferences = DisplayPreferences()
    let regular = PanelLayout(
      width: 1280, sidebarVisible: true, inspectorVisible: true, preferences: preferences)
    #expect(regular.sidebar == 240)
    #expect(regular.conversation == 700)
    #expect(regular.inspector == 340)

    let compact = PanelLayout(
      width: 860, sidebarVisible: true, inspectorVisible: true, preferences: preferences)
    #expect(compact.sidebarCollapsed)
    #expect(compact.sidebar == 0)
    #expect(compact.conversation == 556)
    #expect(compact.inspector == 304)
  }

  @Test func bothDividersResizeIndependently() {
    let initial = PanelLayout(
      width: 1280, sidebarVisible: true, inspectorVisible: true, preferences: DisplayPreferences())
    let left = initial.resized(.sidebar, from: initial.sidebar, by: 90)
    #expect(left.sidebar == 330)
    #expect(left.inspector == initial.inspector)
    #expect(left.conversation == 610)

    let right = initial.resized(.inspector, from: initial.inspector, by: -120)
    #expect(right.sidebar == initial.sidebar)
    #expect(right.inspector == 460)
    #expect(right.conversation == 580)

    let limited = initial.resized(.inspector, from: initial.inspector, by: -500)
    #expect(limited.conversation == 500)
    #expect(limited.inspector == 540)
    #expect(limited.sidebar == initial.sidebar)
    #expect(!limited.compact)
  }

  @Test func theRightDividerCanResizeWhenTheLeftIsCollapsed() {
    let preferences = DisplayPreferences()
    let initial = PanelLayout(
      width: 860, sidebarVisible: true, inspectorVisible: true, preferences: preferences)
    let wider = initial.resized(.inspector, from: initial.inspector, by: -70)
    #expect(wider.sidebarCollapsed)
    #expect(wider.compactHeader)
    #expect(wider.sidebar == 0)
    #expect(wider.inspector == 360)
    #expect(wider.conversation == 500)
    let narrower = initial.resized(.inspector, from: initial.inspector, by: 20)
    #expect(narrower.inspector == 300)
  }

  @Test func narrowWindowsFitAndWideWindowsRestoreSavedWidths() throws {
    let settings = try JSONDecoder().decode(
      DisplayPreferences.self, from: Data(#"{"sidebarWidth":380,"inspectorWidthOverride":520}"#.utf8))
    for width: CGFloat in [860, 1000, 1080, 1280, 1600] {
      let panels = PanelLayout(
        width: width, sidebarVisible: true, inspectorVisible: true, preferences: settings)
      #expect(panels.conversation >= 500)
      #expect(panels.sidebar + panels.inspector + panels.conversation == width)
      #expect(panels.sidebarCollapsed == (width < 1080))
    }
    let wide = PanelLayout(
      width: 1600, sidebarVisible: true, inspectorVisible: true, preferences: settings)
    #expect(wide.sidebar == 380)
    #expect(wide.inspector == 520)
  }

  @MainActor
  @Test func storeReopensBothWidthsFromDisk() {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home)
    var left = store.appearance
    left.sidebarWidth = 345
    store.setAppearance(left)

    var right = store.appearance
    right.inspectorWidth = 483
    store.setAppearance(right)

    let reopened = Store(home: home)
    #expect(reopened.appearance == right)
    #expect(reopened.appearance.sidebarWidth == 345)
    #expect(reopened.appearance.inspectorWidth == 483)
  }

  @Test func savedInspectorWidthClampsAndUnselectedDefaultsRemainAdaptive() throws {
    let undecided = try JSONDecoder().decode(
      DisplayPreferences.self, from: Data(#"{"sidebarWidth":240}"#.utf8))
    #expect(undecided.inspectorWidthOverride == nil)
    #expect(undecided.inspectorWidth == 340)

    let invalid = try JSONDecoder().decode(
      DisplayPreferences.self, from: Data(#"{"inspectorWidthOverride":999,"sidebarWidth":1}"#.utf8))
    #expect(invalid.inspectorWidth == 660)
    #expect(invalid.sidebarWidth == 200)

    var chosen = undecided
    chosen.inspectorWidth = 340
    let reloaded = try JSONDecoder().decode(
      DisplayPreferences.self, from: JSONEncoder().encode(chosen))
    let compact = PanelLayout(
      width: 860, sidebarVisible: true, inspectorVisible: true, preferences: reloaded)
    #expect(compact.inspector == 340)
    #expect(reloaded == chosen)
  }
}
