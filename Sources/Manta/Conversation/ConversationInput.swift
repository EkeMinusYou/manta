import AppKit
import SwiftUI

struct ConversationInput: NSViewRepresentable {
  @Environment(\.display) private var display
  @Environment(\.colorScheme) private var colorScheme
  @Binding var text: String
  @Binding var focused: Bool
  let hint: String
  let lineLimit: Int
  let send: (Bool) -> Void
  let skillKey: (UInt16) -> Bool
  let pasteImages: (NSPasteboard) -> Bool

  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeNSView(context: Context) -> NSScrollView {
    let scroll = NSScrollView()
    scroll.drawsBackground = false
    scroll.hasVerticalScroller = true
    scroll.autohidesScrollers = true
    scroll.scrollerStyle = .overlay
    let input = ConversationTextView(usingTextLayoutManager: false)
    input.drawsBackground = false
    input.isRichText = false
    input.importsGraphics = false
    input.isAutomaticQuoteSubstitutionEnabled = false
    input.isAutomaticDashSubstitutionEnabled = false
    input.allowsUndo = true
    input.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
    input.isVerticallyResizable = true
    input.autoresizingMask = [.width]
    input.textContainerInset = .zero
    input.textContainer?.lineFragmentPadding = 0
    input.textContainer?.widthTracksTextView = true
    input.delegate = context.coordinator
    input.focusChanged = { [weak coordinator = context.coordinator] in coordinator?.updateFocus() }
    scroll.documentView = input
    return scroll
  }

  func updateNSView(_ scroll: NSScrollView, context: Context) {
    guard let input = scroll.documentView as? ConversationTextView else { return }
    context.coordinator.parent = self
    context.coordinator.input = input
    let appearance: NSAppearance.Name = colorScheme == .dark ? .darkAqua : .aqua
    if scroll.appearance?.name != appearance { scroll.appearance = NSAppearance(named: appearance) }
    let changedStyle = context.coordinator.display != display
    if changedStyle {
      context.coordinator.display = display
      let family = display.font.isEmpty ? display.appFont : display.font
      let size = CGFloat(display.fontSize)
      input.font = NSFont(name: family, size: size)
        ?? NSFontManager.shared.font(withFamily: family, traits: [], weight: 5, size: size)
        ?? .systemFont(ofSize: size)
      input.baseFont = input.font
      input.textColor = NSColor(display.textColor)
      input.insertionPointColor = NSColor(display.textColor)
    }
    input.setAccessibilityLabel(hint)
    input.skillKey = skillKey
    input.send = send
    input.pasteImages = pasteImages
    if !input.hasMarkedText(), !input.string.utf8.elementsEqual(text.utf8) {
      input.string = text
      if text.hasPrefix("/") && text.hasSuffix(" ") {
        input.setSelectedRange(NSRange(location: text.utf16.count, length: 0))
      }
      input.undoManager?.removeAllActions(withTarget: input)
      input.refreshMarkers()
      scroll.invalidateIntrinsicContentSize()
    } else if changedStyle {
      input.refreshMarkers()
    }
    input.requestFocus(focused)
  }

  static func dismantleNSView(_ scroll: NSScrollView, coordinator: Coordinator) {
    guard let input = scroll.documentView as? ConversationTextView else { return }
    coordinator.input = nil
    input.delegate = nil
    input.focusChanged = nil
    input.skillKey = nil
    input.send = nil
    input.pasteImages = nil
    input.requestFocus(false)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, nsView scroll: NSScrollView, context: Context)
    -> CGSize?
  {
    guard let width = proposal.width, width.isFinite,
      let input = scroll.documentView as? ConversationTextView,
      let font = input.baseFont ?? input.font, let manager = input.layoutManager, let container = input.textContainer
    else { return nil }
    guard width > 0 else { return .zero }
    if container.size.width != width { container.size.width = width }
    manager.ensureLayout(for: container)
    let lineHeight = ceil(manager.defaultLineHeight(for: font))
    let lastLine = manager.extraLineFragmentTextContainer === container
      ? manager.extraLineFragmentUsedRect.maxY : 0
    let contentHeight = max(manager.usedRect(for: container).maxY, lastLine, lineHeight)
    return CGSize(width: width, height: min(ceil(contentHeight), lineHeight * CGFloat(lineLimit)))
  }

  @MainActor
  final class Coordinator: NSObject, NSTextViewDelegate {
    var parent: ConversationInput
    weak var input: ConversationTextView?
    var display: DisplayPreferences?

    init(_ parent: ConversationInput) { self.parent = parent }

    func textDidChange(_ notification: Notification) {
      guard let input else { return }
      input.refreshMarkers()
      parent.text = input.string
      input.enclosingScrollView?.invalidateIntrinsicContentSize()
    }

    func updateFocus() {
      DispatchQueue.main.async { [weak self] in
        guard let self, let input = self.input else { return }
        let focused = input.window?.firstResponder === input
        input.requestFocus(focused)
        self.parent.focused = focused
      }
    }
  }
}

enum ConversationReturnAction: Equatable {
  case send(interrupt: Bool), newline, ignore

  init?(modifiers: NSEvent.ModifierFlags, isComposing: Bool, isRepeat: Bool) {
    guard !isComposing else { return nil }
    switch modifiers.intersection([.command, .shift, .control, .option]) {
    case []: self = isRepeat ? .ignore : .send(interrupt: false)
    case .command: self = isRepeat ? .ignore : .send(interrupt: true)
    case .shift: self = .newline
    case [.command, .shift]: self = .ignore
    default: return nil
    }
  }
}

func isChatPasteShortcut(_ key: String?, modifiers: NSEvent.ModifierFlags, isComposing: Bool) -> Bool {
  !isComposing && modifiers.intersection([.command, .shift, .control, .option, .function]) == .control
    && key?.lowercased() == "v"
}

final class ConversationTextView: ChatTextView {
  var send: ((Bool) -> Void)?
  var skillKey: ((UInt16) -> Bool)?
  var pasteImages: ((NSPasteboard) -> Bool)?
  var focusChanged: (() -> Void)?
  private var wantsFocus = false

  override func keyDown(with event: NSEvent) {
    if !hasMarkedText(), event.modifierFlags.intersection([.control, .shift, .option, .command]).isEmpty,
       skillKey?(event.keyCode) == true { return }
    if isChatPasteShortcut(event.charactersIgnoringModifiers, modifiers: event.modifierFlags,
                           isComposing: hasMarkedText()) {
      if !event.isARepeat { paste(nil) }
      return
    }
    if !handleReturn(event) { super.keyDown(with: event) }
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if window?.firstResponder === self, event.modifierFlags.contains(.command), !hasMarkedText() {
      if handleReturn(event) { return true }
      if let key = event.characters(byApplyingModifiers: [])?.lowercased(),
        applyShortcut(key, modifiers: event.modifierFlags) { return true }
    }
    return super.performKeyEquivalent(with: event)
  }

  private func handleReturn(_ event: NSEvent) -> Bool {
    // Let the input method consume the Return that commits marked text.
    guard let key = event.charactersIgnoringModifiers, key == "\r" || key == "\n" || key == "\u{3}",
      let action = ConversationReturnAction(
        modifiers: event.modifierFlags, isComposing: hasMarkedText(), isRepeat: event.isARepeat)
    else { return false }
    switch action {
    case let .send(interrupt): send?(interrupt)
    case .newline: insertChatNewline()
    case .ignore: break
    }
    return true
  }

  var baseFont: NSFont?

  func refreshMarkers() {
    if baseFont == nil { baseFont = font }
    formatLines(enabled: true, color: insertionPointColor, inputFont: baseFont)
  }

  override func deleteBackward(_ sender: Any?) {
    let selection = selectedRange()
    if !hasMarkedText(), selectedRanges.count == 1, selection.length == 0, selection.location > 0,
      let marker = ChatLineMarker.parse(string).first(where: {
        NSLocationInRange(selection.location - 1, $0.prefix)
      })
    {
      insertText("", replacementRange: marker.prefix)
      return
    }
    super.deleteBackward(sender)
  }

  func insertChatNewline() {
    let selection = selectedRange()
    let markers = ChatLineMarker.parse(string)
    let source = string as NSString
    guard !hasMarkedText(), selectedRanges.count == 1, selection.length == 0,
      let index = markers.lastIndex(where: { $0.line.location <= selection.location }),
      let edit = markers[index].newline(in: source, at: selection.location)
    else {
      insertNewline(nil)
      return
    }
    if !edit.text.isEmpty, let suffix = markers[index].renumberedSuffix(
      in: source, following: markers[(index + 1)...], from: selection.location)
    {
      insertText(edit.text + suffix.text, replacementRange: suffix.range)
      setSelectedRange(NSRange(location: selection.location + edit.text.utf16.count, length: 0))
    } else {
      insertText(edit.text, replacementRange: edit.range)
    }
  }

  override var readablePasteboardTypes: [NSPasteboard.PasteboardType] {
    super.readablePasteboardTypes + [.png, .tiff, .fileURL]
  }

  override func paste(_ sender: Any?) {
    if pasteImages?(.general) != true { super.paste(sender) }
  }

  override func insertTab(_ sender: Any?) { window?.selectNextKeyView(self) }

  override func insertBacktab(_ sender: Any?) { window?.selectPreviousKeyView(self) }

  override func becomeFirstResponder() -> Bool {
    guard super.becomeFirstResponder() else { return false }
    focusChanged?()
    return true
  }

  override func resignFirstResponder() -> Bool {
    guard super.resignFirstResponder() else { return false }
    focusChanged?()
    return true
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    if wantsFocus { applyFocus() }
  }

  func requestFocus(_ focused: Bool) {
    guard wantsFocus != focused else { return }
    wantsFocus = focused
    applyFocus()
  }

  private func applyFocus() {
    DispatchQueue.main.async { [weak self] in
      guard let self, let window else { return }
      let focused = window.firstResponder === self
      guard focused != wantsFocus else { return }
      window.makeFirstResponder(wantsFocus ? self : nil)
    }
  }
}
