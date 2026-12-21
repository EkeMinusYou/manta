import AppKit
import Testing

@testable import Manta

struct ConversationInputTests {
  @Test func returnShortcuts() {
    #expect(ConversationReturnAction(modifiers: [], isComposing: false, isRepeat: false)
      == .send(interrupt: false))
    #expect(ConversationReturnAction(modifiers: .command, isComposing: false, isRepeat: false)
      == .send(interrupt: true))
    #expect(ConversationReturnAction(modifiers: .shift, isComposing: false, isRepeat: false)
      == .newline)
  }

  @Test(arguments: [[], [.command], [.shift]] as [NSEvent.ModifierFlags])
  func markedTextKeepsReturnInTheInputMethod(modifiers: NSEvent.ModifierFlags) {
    #expect(ConversationReturnAction(modifiers: modifiers, isComposing: true, isRepeat: false) == nil)
  }

  @Test func heldReturnDoesNotSendAfterCompositionCommits() {
    #expect(ConversationReturnAction(modifiers: [], isComposing: false, isRepeat: true) == .ignore)
    #expect(ConversationReturnAction(modifiers: .command, isComposing: false, isRepeat: true) == .ignore)
  }
}
