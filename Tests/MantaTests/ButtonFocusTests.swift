import AppKit
import Testing
@testable import Manta

@MainActor
struct ButtonFocusTests {
  @Test func pointerClearsKeyboardIndicationUntilNavigationResumes() {
    let focus = ButtonFocus()
    #expect(!focus.keyboard)
    focus.keyDown(48, flags: .shift)
    #expect(focus.keyboard)
    focus.keyDown(49, flags: [])
    #expect(focus.keyboard)
    focus.pointerDown()
    #expect(!focus.keyboard)
    focus.keyDown(48, flags: .command)
    focus.keyDown(36, flags: [])
    focus.keyDown(53, flags: [])
    focus.keyDown(0, flags: [])
    #expect(!focus.keyboard)
    focus.keyDown(125, flags: [])
    #expect(focus.keyboard)
    focus.pointerDown()
    focus.keyDown(48, flags: [])
    #expect(focus.keyboard)
  }
}
