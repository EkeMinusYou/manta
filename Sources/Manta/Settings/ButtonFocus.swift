import SwiftUI

// Track input modality without changing the key view loop or intercepting key events.
@MainActor @Observable
final class ButtonFocus {
  static let shared = ButtonFocus()
  private(set) var keyboard = false

  func keyDown(_ code: UInt16, flags: NSEvent.ModifierFlags) {
    guard !flags.contains(.command) else { return }
    switch code {
    case 48, 123...126: // Tab and arrow keys
      keyboard = true
    case 97 where flags.contains(.control): // Control-F6
      keyboard = true
    default: break
    }
  }

  func pointerDown() { keyboard = false }
}

struct ButtonFocusRing: View {
  @Environment(\.display) private var display
  @Environment(\.colorSchemeContrast) private var contrast

  var body: some View {
    RoundedRectangle(cornerRadius: 10, style: .continuous)
      .strokeBorder(display.accent.ink, lineWidth: contrast == .increased ? 2.5 : 1.5)
      .padding(-2)
      .allowsHitTesting(false).accessibilityHidden(true)
  }
}

private struct ButtonFocusModifier: ViewModifier {
  @FocusState private var focused: Bool
  @Environment(\.isEnabled) private var enabled

  func body(content: Content) -> some View {
    content.focused($focused).focusEffectDisabled()
      .overlay {
        if focused && enabled && ButtonFocus.shared.keyboard { ButtonFocusRing() }
      }
  }
}

extension View {
  func mantaButtonStyle<S: ButtonStyle>(_ style: S) -> some View {
    buttonStyle(style).modifier(ButtonFocusModifier())
  }

  func mantaButtonStyle<S: PrimitiveButtonStyle>(_ style: S) -> some View {
    buttonStyle(style).modifier(ButtonFocusModifier())
  }
}
