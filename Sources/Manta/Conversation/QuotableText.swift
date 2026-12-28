import AppKit
import SwiftUI

struct QuotableText: NSViewRepresentable {
  enum Style: Equatable {
    case body, prose, heading, code, sent, title
  }

  @Environment(\.messageRenderCache) private var cache
  @Environment(\.display) private var display
  @Environment(\.colorScheme) private var colorScheme
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let text: String
  let style: Style
  var lineLimit: Int? = nil
  var language = ""
  let onQuote: ((String) -> Void)?

  func makeNSView(context: Context) -> QuoteTextView {
    QuoteTextView()
  }

  func updateNSView(_ view: QuoteTextView, context: Context) {
    view.onQuote = onQuote
    view.animatesOffer = !display.reduceEffects && !reduceMotion
    let appearance: NSAppearance.Name = colorScheme == .dark ? .darkAqua : .aqua
    if view.appearance?.name != appearance { view.appearance = NSAppearance(named: appearance) }
    view.update(
      text: text, style: style, display: display, lineLimit: lineLimit, language: language, cache: cache)
  }

  static func dismantleNSView(_ view: QuoteTextView, coordinator: ()) {
    view.highlighting?.cancel()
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
    if style == .prose {
      let result = NSMutableAttributedString()
      for part in text.components(separatedBy: "\n\n") {
        let paragraph = attributedText(part, style: .body, display: display)
        guard paragraph.length > 0 else { continue }
        if result.length > 0 {
          result.append(NSAttributedString(string: "\n"))
          let start = result.length
          result.append(paragraph)
          let first = (paragraph.string as NSString).paragraphRange(for: NSRange(location: 0, length: 0))
          let range = NSRange(location: start, length: first.length)
          let original = paragraph.attribute(.paragraphStyle, at: 0, effectiveRange: nil) as? NSParagraphStyle
          let style = original?.mutableCopy() as? NSMutableParagraphStyle ?? NSMutableParagraphStyle()
          style.paragraphSpacingBefore = 11
          result.addAttribute(.paragraphStyle, value: style, range: range)
        } else {
          result.append(paragraph)
        }
      }
      return result
    }
    let family = display.font.isEmpty ? display.appFont : display.font
    let size = CGFloat(
      style == .title ? 14 * Double(display.uiScale) / 100 : Double(display.fontSize))
      * (style == .heading ? 1.18 : 1)
    let regular = customFont(family, size: size) ?? .systemFont(ofSize: size)
    let codeSize = style == .code ? CGFloat(display.codeSize) : min(size * 0.92, CGFloat(display.codeSize))
    let mono =
      customFont(display.codeFont, size: codeSize)
      ?? .monospacedSystemFont(ofSize: codeSize, weight: .regular)
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing =
      switch style {
      case .code: CGFloat(display.codeSize) * 0.28
      case .title: 0
      default: display.lineSpacing
      }
    let ink = NSColor(style == .title ? .mantaInk : display.textColor)
    if style == .code || (style == .sent && !text.contains("`")) {
      return NSAttributedString(
        string: text,
        attributes: [
          .font: style == .code ? mono : regular, .paragraphStyle: paragraph, .foregroundColor: ink,
        ])
    }
    let parsed: AttributedString
    if style == .sent {
      parsed = literalTextWithInlineCode(text)
    } else if style == .body || style == .heading {
      parsed =
        (try? AttributedString(
          markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        )) ?? AttributedString(text)
    } else {
      parsed = AttributedString(text)
    }
    let rendered = NSMutableAttributedString()
    for run in parsed.runs {
      let intent = run.inlinePresentationIntent ?? []
      var font = intent.contains(.code) ? mono : regular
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
      if intent.contains(.code) {
        attributes[.foregroundColor] = ink.withAlphaComponent(0.91)
        attributes[.backgroundColor] = InlineCodeLayoutManager.background
      }
      if intent.contains(.strikethrough) {
        attributes[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
      }
      if let url = run.link, ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
        attributes[.link] = url
      }
      rendered.append(
        NSAttributedString(string: String(parsed[run.range].characters), attributes: attributes))
    }
    if style == .body || style == .heading {
      repairStrongEmphasis(rendered, source: text)
      if style == .body { indentLists(rendered, paragraph: paragraph, font: regular) }
    }
    return rendered
  }

  // CommonMark can leave paired delimiters around punctuation next to Japanese text.
  private static let strong = try! NSRegularExpression(
    pattern: #"(?<!\*)\*\*(?![\s*])[^*\r\n]+?(?<!\s)\*\*(?!\*)"#)

  private static func repairStrongEmphasis(_ value: NSMutableAttributedString, source: String) {
    guard source.contains("**"), !source.contains(#"\*"#), value.string.contains("**") else { return }
    let matches = strong.matches(in: value.string, range: NSRange(location: 0, length: value.length))
    for match in matches.reversed() {
      let start = match.range.location
      let end = NSMaxRange(match.range) - 2
      guard [start, start + 1, end, end + 1].allSatisfy({
        value.attribute(.backgroundColor, at: $0, effectiveRange: nil) == nil
      }) else { continue }
      let inner = NSRange(location: start + 2, length: end - start - 2)
      value.enumerateAttribute(.font, in: inner) { attribute, range, _ in
        if let font = attribute as? NSFont {
          value.addAttribute(.font, value: NSFontManager.shared.convert(font, toHaveTrait: .boldFontMask), range: range)
        }
      }
      value.deleteCharacters(in: NSRange(location: end, length: 2))
      value.deleteCharacters(in: NSRange(location: start, length: 2))
    }
  }

  private static let list = try! NSRegularExpression(
    pattern: #"(?m)^([ \t]*)([•◦]|[0-9]{1,5}[.)])[ \t]+"#)

  private static func indentLists(_ value: NSMutableAttributedString, paragraph: NSParagraphStyle, font: NSFont) {
    let string = value.string as NSString
    let matches = list.matches(in: value.string, range: NSRange(location: 0, length: string.length))
    for match in matches.reversed() {
      let spaces = match.range(at: 1)
      let marker = match.range(at: 2).location
      guard value.attribute(.backgroundColor, at: marker, effectiveRange: nil) == nil else { continue }
      let style = paragraph.mutableCopy() as! NSMutableParagraphStyle
      let width = (string.substring(with: NSRange(location: marker, length: NSMaxRange(match.range) - marker))
        as NSString).size(withAttributes: [.font: font]).width
      style.firstLineHeadIndent = CGFloat(min(4, (spaces.length + 1) / 2)) * font.pointSize * 1.45
      style.headIndent = style.firstLineHeadIndent + width
      style.paragraphSpacing = font.pointSize * 0.22
      value.addAttribute(.paragraphStyle, value: style, range: string.paragraphRange(for: match.range))
      value.deleteCharacters(in: spaces)
    }
  }

  private static let inlineCode = try? NSRegularExpression(
    pattern: #"(?<![\\`])`([^`\r\n]+)`(?!`)"#)

  private static func literalTextWithInlineCode(_ text: String) -> AttributedString {
    let original = text as NSString
    var result = AttributedString()
    var start = 0
    inlineCode?.enumerateMatches(in: text, range: NSRange(location: 0, length: original.length)) {
      match, _, _ in
      guard let match else { return }
      result.append(
        AttributedString(
          original.substring(with: NSRange(location: start, length: match.range.location - start))))
      var code = AttributedString(original.substring(with: match.range(at: 1)))
      code.inlinePresentationIntent = .code
      result.append(code)
      start = NSMaxRange(match.range)
    }
    result.append(AttributedString(original.substring(from: start)))
    return result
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

private final class InlineCodeLayoutManager: NSLayoutManager {
  static let background = NSColor(Color.pair(0xEEF1F2, 0x282E30))

  override func fillBackgroundRectArray(
    _ rects: UnsafePointer<NSRect>, count: Int, forCharacterRange range: NSRange, color: NSColor
  ) {
    guard color == Self.background, range.location < (textStorage?.length ?? 0) else {
      super.fillBackgroundRectArray(rects, count: count, forCharacterRange: range, color: color)
      return
    }
    color.setFill()
    let font = textStorage?.attribute(.font, at: range.location, effectiveRange: nil) as? NSFont
    for index in 0..<count {
      var rect = rects[index].insetBy(dx: -2, dy: 0)
      if let font { rect.size.height = min(rect.height, defaultLineHeight(for: font) + 4) }
      NSBezierPath(roundedRect: rect, xRadius: 3, yRadius: 3).fill()
    }
  }
}

final class QuoteTextView: ChatTextView, NSTextViewDelegate {
  private static let quoteTitle = "選択範囲を引用"
  private static let unconstrained: CGFloat = 1_000_000
  private let storage = NSTextStorage()
  private var measured = [CGFloat: CGSize]()
  private var source: String?
  private var style: QuotableText.Style?
  private var language = ""
  private var spans = [CodeSyntax.Span]()
  private(set) var highlighting: Task<Void, Never>?
  private var display: DisplayPreferences?
  private var offerTask: Task<Void, Never>?
  private var offer: NSPopover?
  var onQuote: ((String) -> Void)? {
    didSet {
      guard (oldValue == nil) != (onQuote == nil) else { return }
      setAccessibilityCustomActions(
        onQuote == nil
          ? []
          : [
            NSAccessibilityCustomAction(
              name: Self.quoteTitle, target: self, selector: #selector(quoteFromAccessibility))
          ])
    }
  }
  var animatesOffer = true

  init() {
    let manager = InlineCodeLayoutManager()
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
  }

  required init?(coder: NSCoder) { nil }

  func update(
    text: String, style: QuotableText.Style, display: DisplayPreferences, lineLimit: Int?,
    language: String = "", cache: MessageRenderCache? = nil
  ) {
    let maximumLines = lineLimit ?? 0
    if let container = textContainer, container.maximumNumberOfLines != maximumLines {
      measured.removeAll(keepingCapacity: true)
      container.maximumNumberOfLines = maximumLines
      container.lineBreakMode = lineLimit == nil ? .byWordWrapping : .byTruncatingTail
      invalidateIntrinsicContentSize()
    }
    let sameText = self.style == style && source?.utf8.elementsEqual(text.utf8) == true
    let changed = !sameText || self.language != language
    guard changed || self.display != display else { return }
    measured.removeAll(keepingCapacity: true)
    let ranges = selectedRanges
    if changed {
      highlighting?.cancel()
      highlighting = nil
    }
    if style == .code, self.style == style, self.display == display, self.language == language,
      let source, text.utf8.starts(with: source.utf8)
    {
      let suffix = String(decoding: text.utf8.dropFirst(source.utf8.count), as: UTF8.self)
      storage.append(QuotableText.attributedText(suffix, style: style, display: display))
    } else {
      let reusable = changed ? [] : spans
      spans = []
      textContainer?.lineFragmentPadding = style != .code && text.contains("`") ? 2 : 0
      let rendered = cache?.attributedText(text, style: style, display: display)
        ?? QuotableText.attributedText(text, style: style, display: display)
      storage.setAttributedString(rendered)
      applyColors(reusable)
    }
    formatLines(enabled: style == .sent, color: NSColor(display.textColor))
    source = text
    self.style = style
    self.display = display
    self.language = language
    linkTextAttributes = [
      .foregroundColor: NSColor(display.accent.ink),
      .underlineStyle: NSUnderlineStyle.single.rawValue,
    ]
    if sameText { selectedRanges = ranges }
    invalidateIntrinsicContentSize()
    if changed, style == .code, !language.isEmpty {
      highlighting = Task { [weak self] in
        let spans = await CodeSyntax.shared.spans(in: text, language: language)
        guard !Task.isCancelled, let self else { return }
        self.applyColors(spans)
      }
    }
  }

  private static let palette: [CodeSyntax.Ink: NSColor] = [
    .keyword: NSColor(Color.pair(0xA32D65, 0xFF91B6)),
    .function: NSColor(Color.pair(0x5944A8, 0xC4AEFF)),
    .type: NSColor(Color.pair(0x006A69, 0x72D8CC)),
    .literal: NSColor(Color.pair(0x934615, 0xFFB572)),
    .string: NSColor(Color.pair(0x196638, 0x9AD695)),
    .property: NSColor(Color.pair(0x145BA0, 0x8DC7FF)),
    .comment: NSColor(Color.mantaMuted),
  ]

  private func applyColors(_ next: [CodeSyntax.Span]) {
    var common = 0
    while common < min(spans.count, next.count), spans[common] == next[common] { common += 1 }
    guard common < max(spans.count, next.count) else { return }
    storage.beginEditing()
    if common < spans.count, let display {
      let start = spans[common].range.location
      storage.addAttribute(
        .foregroundColor, value: NSColor(display.textColor),
        range: NSRange(location: start, length: storage.length - start))
    }
    for span in next.dropFirst(common) {
      if let color = Self.palette[span.ink] {
        storage.addAttribute(.foregroundColor, value: color, range: span.range)
      }
    }
    storage.endEditing()
    spans = next
  }

  private func constrain(to width: CGFloat) {
    guard let container = textContainer, container.size.width != width else { return }
    container.size = NSSize(width: width, height: Self.unconstrained)
  }

  func fittingSize(width: CGFloat?) -> CGSize {
    guard let manager = layoutManager, let container = textContainer else { return .zero }
    let available = width.flatMap { $0.isFinite ? max(1, $0) : nil } ?? Self.unconstrained
    constrain(to: available)
    if let size = measured[available] { return size }
    manager.ensureLayout(for: container)
    let rect = manager.usedRect(for: container)
    let trailingLine =
      manager.extraLineFragmentTextContainer === container
      ? manager.extraLineFragmentUsedRect.maxY : 0
    let size = CGSize(
      width: min(available, ceil(rect.maxX)), height: ceil(max(rect.maxY, trailingLine)))
    if measured.count >= 4 { measured.removeAll(keepingCapacity: true) }
    measured[available] = size
    return size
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
    if onQuote != nil, selectedExcerpt != nil {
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
    guard let onQuote, let excerpt = selectedExcerpt else { return false }
    dismissOffer()
    onQuote(excerpt)
    return true
  }

  func textViewDidChangeSelection(_ notification: Notification) {
    dismissOffer()
    guard onQuote != nil, window?.isKeyWindow == true, window?.firstResponder === self,
      selectedRange().length > 0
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
    guard onQuote != nil, window?.isKeyWindow == true, window?.firstResponder === self,
      selectedExcerpt != nil,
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
        .mantaButtonStyle(.plain)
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
