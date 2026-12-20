import AppKit
import SwiftUI

struct QuotableText: NSViewRepresentable {
  enum Style: Equatable {
    case body, heading, code, plain, title
  }

  @Environment(\.display) private var display
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let text: String
  let style: Style
  var lineLimit: Int? = nil
  let onQuote: (String) -> Void

  func makeNSView(context: Context) -> QuoteTextView {
    QuoteTextView()
  }

  func updateNSView(_ view: QuoteTextView, context: Context) {
    view.onQuote = onQuote
    view.animatesOffer = !display.reduceEffects && !reduceMotion
    let appearance: NSAppearance.Name = colorScheme == .dark ? .darkAqua : .aqua
    if view.appearance?.name != appearance { view.appearance = NSAppearance(named: appearance) }
    view.update(text: text, style: style, display: display, lineLimit: lineLimit)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, nsView: QuoteTextView, context: Context)
    -> CGSize?
  {
    if proposal.width == 0 { return .zero }
    return nsView.fittingSize(width: style == .code ? nil : proposal.width)
  }

  static func attributedText(_ text: String, style: Style, display: DisplayPreferences)
    -> NSAttributedString
  {
    let family = display.font.isEmpty ? display.appFont : display.font
    let size = CGFloat(
      style == .title ? 14 * Double(display.uiScale) / 100 : Double(display.fontSize))
    let regular = customFont(family, size: size) ?? .systemFont(ofSize: size)
    let mono =
      customFont(display.codeFont, size: CGFloat(display.codeSize))
      ?? .monospacedSystemFont(ofSize: CGFloat(display.codeSize), weight: .regular)
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing =
      switch style {
      case .code: CGFloat(display.codeSize) * 0.28
      case .title: 0
      default: display.lineSpacing
      }
    let parsed: AttributedString
    if style == .body || style == .heading {
      parsed =
        (try? AttributedString(
          markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        )) ?? AttributedString(text)
    } else {
      parsed = AttributedString(text)
    }
    let rendered = NSMutableAttributedString()
    let ink = NSColor(style == .title ? .mantaInk : display.textColor)
    for run in parsed.runs {
      let intent = run.inlinePresentationIntent ?? []
      var font = style == .code || intent.contains(.code) ? mono : regular
      if style == .title {
        font =
          customFont(display.appFont, size: size, traits: .boldFontMask)
          ?? .systemFont(ofSize: size, weight: .semibold)
      } else if style == .heading || intent.contains(.stronglyEmphasized) {
        font = NSFontManager.shared.convert(font, toHaveTrait: .boldFontMask)
      }
      if intent.contains(.emphasized) {
        font = NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask)
      }
      var attributes: [NSAttributedString.Key: Any] = [
        .font: font, .paragraphStyle: paragraph, .foregroundColor: ink,
      ]
      if intent.contains(.strikethrough) {
        attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
      }
      if let url = run.link, ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
        attributes[.link] = url
      }
      rendered.append(
        NSAttributedString(string: String(parsed[run.range].characters), attributes: attributes))
    }
    return rendered
  }

  private static func customFont(
    _ name: String, size: CGFloat, traits: NSFontTraitMask = []
  ) -> NSFont? {
    guard !name.isEmpty else { return nil }
    if let font = NSFont(name: name, size: size) {
      return traits.isEmpty ? font : NSFontManager.shared.convert(font, toHaveTrait: traits)
    }
    return NSFontManager.shared.font(withFamily: name, traits: traits, weight: 5, size: size)
  }

  static func excerpt(in text: String, selection: NSRange, visibleLength: Int) -> String? {
    let utf16 = text as NSString
    guard selection.location < min(utf16.length, visibleLength), selection.length > 0 else {
      return nil
    }
    let range = NSRange(
      location: selection.location,
      length: min(selection.length, min(utf16.length, visibleLength) - selection.location))
    let selected = utf16.substring(with: range)
    return selected.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : selected
  }
}

final class QuoteTextView: NSTextView, NSTextViewDelegate {
  private static let quoteTitle = "選択範囲を引用"
  private static let unconstrained: CGFloat = 1_000_000
  private let storage = NSTextStorage()
  private var source: String?
  private var style: QuotableText.Style?
  private var display: DisplayPreferences?
  private var offerTask: Task<Void, Never>?
  private var offer: NSPopover?
  var onQuote: (String) -> Void = { _ in }
  var animatesOffer = true

  init() {
    let manager = NSLayoutManager()
    let container = NSTextContainer(
      containerSize: NSSize(width: Self.unconstrained, height: Self.unconstrained))
    storage.addLayoutManager(manager)
    manager.addTextContainer(container)
    super.init(frame: .zero, textContainer: container)
    container.widthTracksTextView = false
    container.heightTracksTextView = false
    container.lineFragmentPadding = 0
    textContainerInset = .zero
    isHorizontallyResizable = false
    isVerticallyResizable = false
    isEditable = false
    isSelectable = true
    drawsBackground = false
    isAutomaticLinkDetectionEnabled = false
    delegate = self
    setAccessibilityCustomActions([
      NSAccessibilityCustomAction(
        name: Self.quoteTitle, target: self, selector: #selector(quoteFromAccessibility))
    ])
  }

  required init?(coder: NSCoder) { nil }

  func update(text: String, style: QuotableText.Style, display: DisplayPreferences, lineLimit: Int?)
  {
    let maximumLines = lineLimit ?? 0
    if let container = textContainer, container.maximumNumberOfLines != maximumLines {
      container.maximumNumberOfLines = maximumLines
      container.lineBreakMode = lineLimit == nil ? .byWordWrapping : .byTruncatingTail
      invalidateIntrinsicContentSize()
    }
    guard source != text || self.style != style || self.display != display else { return }
    let sameText = source == text && self.style == style
    let ranges = selectedRanges
    source = text
    self.style = style
    self.display = display
    textStorage?.setAttributedString(
      QuotableText.attributedText(text, style: style, display: display))
    linkTextAttributes = [
      .foregroundColor: NSColor(display.accent.ink),
      .underlineStyle: NSUnderlineStyle.single.rawValue,
    ]
    if sameText { selectedRanges = ranges }
    invalidateIntrinsicContentSize()
  }

  private func constrain(to width: CGFloat) {
    guard let container = textContainer, container.size.width != width else { return }
    container.size = NSSize(width: width, height: Self.unconstrained)
  }

  func fittingSize(width: CGFloat?) -> CGSize {
    guard let manager = layoutManager, let container = textContainer else { return .zero }
    let available = width.flatMap { $0.isFinite ? max(1, $0) : nil } ?? Self.unconstrained
    constrain(to: available)
    manager.ensureLayout(for: container)
    let rect = manager.usedRect(for: container)
    let trailingLine =
      manager.extraLineFragmentTextContainer === container
      ? manager.extraLineFragmentUsedRect.maxY : 0
    return CGSize(
      width: min(available, ceil(rect.maxX)), height: ceil(max(rect.maxY, trailingLine)))
  }

  override func layout() {
    super.layout()
    constrain(to: style == .code ? Self.unconstrained : max(1, bounds.width))
  }

  var selectedExcerpt: String? {
    let selection = selectedRange()
    guard selection.length > 0 else { return nil }
    var visibleLength = (string as NSString).length
    if let container = textContainer, container.maximumNumberOfLines > 0,
      let manager = layoutManager
    {
      let glyphs = manager.glyphRange(for: container)
      guard glyphs.length > 0 else { return nil }
      let cut = manager.truncatedGlyphRange(inLineFragmentForGlyphAt: NSMaxRange(glyphs) - 1)
      let end = cut.location == NSNotFound ? NSMaxRange(glyphs) : cut.location
      let visible = NSRange(location: glyphs.location, length: max(0, end - glyphs.location))
      visibleLength = NSMaxRange(
        manager.characterRange(forGlyphRange: visible, actualGlyphRange: nil))
    }
    return QuotableText.excerpt(in: string, selection: selection, visibleLength: visibleLength)
  }

  override func menu(for event: NSEvent) -> NSMenu? {
    dismissOffer()
    let menu = super.menu(for: event) ?? NSMenu()
    let id = NSUserInterfaceItemIdentifier("quoteSelection")
    if let existing = menu.items.first(where: { $0.identifier == id }) { menu.removeItem(existing) }
    if selectedExcerpt != nil {
      let item = NSMenuItem(
        title: Self.quoteTitle, action: #selector(quoteFromMenu), keyEquivalent: "u")
      item.identifier = id
      item.keyEquivalentModifierMask = [.command, .shift]
      item.target = self
      menu.insertItem(item, at: 0)
    }
    return menu
  }

  override func keyDown(with event: NSEvent) {
    let modifiers = event.modifierFlags.intersection([.command, .shift, .control, .option])
    if modifiers == [.command, .shift], event.charactersIgnoringModifiers?.lowercased() == "u",
      quoteFromAccessibility()
    {
      return
    }
    super.keyDown(with: event)
  }

  override func mouseDown(with event: NSEvent) {
    dismissOffer()
    super.mouseDown(with: event)
  }

  override func viewWillMove(toWindow newWindow: NSWindow?) {
    if newWindow == nil { dismissOffer() }
    super.viewWillMove(toWindow: newWindow)
  }

  @objc private func quoteFromMenu() {
    _ = quoteFromAccessibility()
  }

  @objc private func quoteFromAccessibility() -> Bool {
    guard let excerpt = selectedExcerpt else { return false }
    dismissOffer()
    onQuote(excerpt)
    return true
  }

  func textViewDidChangeSelection(_ notification: Notification) {
    dismissOffer()
    guard window?.isKeyWindow == true, window?.firstResponder === self, selectedRange().length > 0
    else {
      return
    }
    offerTask = Task { @MainActor [weak self] in
      do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
      self?.showOffer()
    }
  }

  private func dismissOffer() {
    offerTask?.cancel()
    offerTask = nil
    offer?.close()
    offer = nil
  }

  private func showOffer() {
    guard window?.isKeyWindow == true, window?.firstResponder === self, selectedExcerpt != nil,
      let manager = layoutManager, let container = textContainer
    else { return }
    let glyphs = manager.glyphRange(forCharacterRange: selectedRange(), actualCharacterRange: nil)
    let selection = manager.boundingRect(forGlyphRange: glyphs, in: container)
      .offsetBy(dx: textContainerOrigin.x, dy: textContainerOrigin.y)
      .intersection(visibleRect)
    guard !selection.isEmpty else { return }
    let popover = NSPopover()
    popover.behavior = .transient
    popover.animates = animatesOffer
    let controller = NSHostingController(
      rootView:
        Button { [weak self] in
          self?.quoteFromMenu()
        } label: {
          Label("引用", systemImage: "quote.opening")
            .padding(.horizontal, 6)
            .padding(.vertical, 3)
        }
        .buttonStyle(.plain)
        .help(Self.quoteTitle)
        .padding(5)
    )
    popover.contentViewController = controller
    let size = controller.sizeThatFits(in: NSSize(width: 160, height: 60))
    popover.contentSize = size
    offer = popover
    popover.show(relativeTo: selection, of: self, preferredEdge: .minY)
  }
}
