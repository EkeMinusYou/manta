import SwiftUI

struct DropdownOption<Value: Hashable>: Identifiable, Equatable {
  enum Tone { case normal, caution, destructive }

  let id: Value
  let title: String
  let symbol: String?
  let provider: Provider?
  let detail: String?
  let tone: Tone
  let enabled: Bool
  let fontSample: String?

  init(
    _ id: Value, _ title: String, symbol: String? = nil, provider: Provider? = nil, detail: String? = nil,
    tone: Tone = .normal, enabled: Bool = true, fontSample: String? = nil
  ) {
    self.id = id
    self.title = title
    self.symbol = symbol
    self.provider = provider
    self.detail = detail
    self.tone = tone
    self.enabled = enabled
    self.fontSample = fontSample
  }

  var description: String { detail.map { title + "\n" + $0 } ?? title }
}

extension DropdownOption where Value == String {
  static func account(_ account: Account) -> Self { .init(account.id, account.label, provider: account.provider) }
}

struct DropdownChoices<Value: Hashable> {
  typealias Option = DropdownOption<Value>
  let rows: [Option]
  let selected: Value?

  init(_ options: [Option], selection: Value?, query: String = "") {
    selected = selection
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    rows = term.isEmpty ? options : options.filter { $0.description.localizedStandardContains(term) }
  }

  func isSelected(_ row: Option) -> Bool { selected == .some(row.id) }

  func confirmed(_ cursor: Option?, filtering: Bool) -> Option? {
    let current = cursor ?? rows.first(where: isSelected)
    let match = filtering && selected != nil ? rows.first(where: \.enabled) : nil
    guard let row = current ?? match, row.enabled, rows.contains(row) else { return nil }
    return row
  }

  func next(from current: Option?, forward: Bool) -> Option? {
    let available = rows.filter(\.enabled)
    guard let current, let index = available.firstIndex(of: current) else {
      return forward ? available.first : available.last
    }
    let next = index + (forward ? 1 : -1)
    return available.indices.contains(next) ? available[next] : current
  }
}

enum DropdownStyle { case field, inline, outline, more }

struct DropdownButton<Content: View>: View {
  @Environment(\.display) private var display
  @Environment(\.isEnabled) private var enabled
  let label: String
  let value: String
  var detail: String?
  var provider: Provider?
  var symbol: String?
  var style = DropdownStyle.field
  var edge = Edge.bottom
  var onOpen: (() -> Void)?
  @ViewBuilder let content: (CGFloat) -> Content
  @State private var presented = false
  @State private var hovering = false
  @State private var width: CGFloat = 0
  @FocusState private var focused: Bool
  private var showFocus: Bool { focused && ButtonFocus.shared.keyboard }

  var body: some View {
    Button {
      if !presented { onOpen?() }
      presented.toggle()
    } label: {
      if style == .field {
        caption.fieldBorder(focused: presented || showFocus, menu: true)
      } else {
        let outline = RoundedRectangle(cornerRadius: 8)
        caption
          .padding(.horizontal, style == .outline ? 14 : 6)
          .frame(minWidth: 30, minHeight: style == .outline ? 34 : 26)
          .background(
            presented || (hovering && enabled)
              ? display.accent.tint : (style == .outline ? Color.mantaCard : .clear),
            in: outline)
          .overlay {
            if style == .outline || showFocus {
              outline.strokeBorder(showFocus || presented ? display.accent.ink : Color.mantaLine)
            }
          }.contentShape(Rectangle())
      }
    }
    .buttonStyle(.plain).focused($focused).focusEffectDisabled()
    .onHover { hovering = $0 }
    .accessibilityLabel(label).accessibilityValue(detail.map { value + " " + $0 } ?? value)
    .help(value.isEmpty ? label : value)
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    .mantaPopover(isPresented: $presented, arrowEdge: edge) {
      content(width)
        .lineLimit(nil).foregroundStyle(Color.mantaInk).background(Color.mantaSurface)
        .presentationBackground(Color.mantaSurface)
    }
  }

  private var caption: some View {
    let ink: Color = style == .inline || presented ? display.accent.ink : Color.mantaInk
    return HStack(spacing: 8) {
      if style == .more {
        Image(systemName: "ellipsis").font(.system(size: 14, weight: .semibold))
          .foregroundStyle(presented ? display.accent.ink : Color.mantaMuted)
      } else {
        if let provider { AgentIcon(provider: provider) }
        else if let symbol {
          Image(systemName: symbol).font(display.ui(14, .medium))
            .foregroundStyle(style == .field ? Color.mantaMuted : ink)
        }
        Text(verbatim: value).lineLimit(1).truncationMode(.middle).foregroundStyle(ink)
          .font(display.ui(style == .inline ? 13 : 14, style == .field ? .medium : .semibold))
          .layoutPriority(1)
        if style == .field { Spacer(minLength: 0) }
        if let detail {
          Text(verbatim: detail).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
            .lineLimit(1).truncationMode(.middle).help(detail)
        }
        Image(systemName: presented ? "chevron.up" : "chevron.down")
          .font(.system(size: style == .inline ? 10 : 11, weight: .semibold))
          .foregroundStyle(style == .inline || presented ? display.accent.ink : Color.mantaMuted)
          .accessibilityHidden(true)
      }
    }
  }
}

struct ChoiceMenu<Value: Hashable>: View {
  let label: String
  @Binding var selection: Value
  let options: [DropdownOption<Value>]
  var value: String?
  var symbol: String?
  var style = DropdownStyle.field

  var body: some View {
    let title = value ?? options.first(where: { $0.id == selection })?.title ?? "選んでください"
    DropdownButton(label: label, value: title,
                   provider: options.first(where: { $0.id == selection })?.provider, symbol: symbol, style: style) { width in
      DropdownList(options: options, selection: .some(selection), width: max(width, 300)) {
        selection = $0
      }
    }
    .disabled(!options.contains(where: \.enabled))
  }
}

struct DropdownList<Value: Hashable>: View {
  typealias Option = DropdownOption<Value>
  private enum FocusTarget { case search, list }
  @Environment(\.dismiss) private var dismiss
  @Environment(\.display) private var display
  let options: [Option]
  var selection: Value?
  var width: CGFloat = 325
  var searchPrompt: String?
  var minimumRowHeight: CGFloat = 36
  var fillsSpace = false
  var inlineDetails = false
  var submenus: Set<Value> = []
  let select: (Value) -> Void

  @State private var query = ""
  @State private var cursor: Option?
  @FocusState private var focus: FocusTarget?

  private var searchable: Bool { searchPrompt != nil || options.count > 8 }
  private func rowHeight(for option: Option) -> CGFloat {
    let title = max(36, 32 * CGFloat(display.uiScale) / 100)
    return max(minimumRowHeight, title + (inlineDetails || option.detail == nil ? 0 : 18))
  }

  var body: some View {
    let choices = DropdownChoices(options, selection: selection, query: query)
    VStack(spacing: 8) {
      if searchable {
        HStack(spacing: 8) {
          Image(systemName: "magnifyingglass").foregroundStyle(Color.mantaMuted)
          TextField(searchPrompt ?? "候補を検索", text: $query)
            .textFieldStyle(.plain).font(display.ui(14)).focused($focus, equals: .search)
            .onSubmit { commit(choices) }
        }.fieldBorder(focused: focus == .search)
      }
      ScrollViewReader { reader in
        ScrollView {
          LazyVStack(spacing: 2) {
            ForEach(choices.rows) { option in
              if option.tone == .destructive && option != choices.rows.first {
                Hairline().padding(.horizontal, 7).padding(.vertical, 3)
              }
              row(option, selected: choices.isSelected(option))
            }
          }
        }
        .frame(height: fillsSpace ? nil : listHeight(choices.rows))
        .scrollBounceBehavior(.basedOnSize)
        .overlay {
          if choices.rows.isEmpty {
            Text("一致する候補がありません。").font(display.ui(13)).foregroundStyle(Color.mantaMuted)
          }
        }
        .onAppear {
          if let selected = choices.rows.first(where: choices.isSelected) {
            reader.scrollTo(selected.id, anchor: .center)
          }
          focus = searchable ? .search : .list
        }
        .onChange(of: choices.rows) {
          cursor = nil
          if let first = choices.rows.first { reader.scrollTo(first.id, anchor: .top) }
        }
        .onChange(of: cursor) {
          if let cursor { reader.scrollTo(cursor.id) }
        }
      }
    }
    .padding(8).frame(width: width)
    .background(Color.mantaSurface)
    .focusable(!searchable).focusEffectDisabled()
    .focused($focus, equals: .list)
    .onKeyPress(keys: [.upArrow, .downArrow]) { key in
      let current = cursor ?? choices.rows.first(where: choices.isSelected)
      cursor = choices.next(from: current, forward: key.key == .downArrow)
      return .handled
    }
    .onKeyPress(keys: [.return, .space]) { _ in
      if searchable { return .ignored }
      commit(choices)
      return .handled
    }
    .onExitCommand { dismiss() }
  }

  private func listHeight(_ rows: [Option]) -> CGFloat {
    if searchable { return 276 }
    var height = CGFloat(max(0, rows.count - 1)) * 2
    for row in rows {
      height += rowHeight(for: row)
      if row.tone == .destructive && row != rows.first { height += 9 }
    }
    return min(310, max(minimumRowHeight, height))
  }

  private func commit(_ choices: DropdownChoices<Value>) {
    if let row = choices.confirmed(cursor, filtering: !query.isEmpty) {
      choose(row)
    }
  }

  private func choose(_ option: Option) {
    guard option.enabled, options.contains(option) else { return }
    if !submenus.contains(option.id) { dismiss() }
    select(option.id)
  }

  private func row(_ option: Option, selected: Bool) -> some View {
    let color: Color = switch option.tone {
    case .normal: selected ? display.accent.ink : Color.mantaInk
    case .caution: Color.mantaWarning
    case .destructive: Color.pair(0xB03439, 0xF69797)
    }
    return Button {
      choose(option)
    } label: {
      HStack(spacing: 10) {
        if let provider = option.provider { AgentIcon(provider: provider) }
        else if let symbol = option.symbol {
          Image(systemName: symbol).font(.system(size: 14, weight: .medium))
            .foregroundStyle(selected || option.tone != .normal ? color : Color.mantaMuted)
            .frame(width: 16).accessibilityHidden(true)
        }
        let labels = inlineDetails
          ? AnyLayout(HStackLayout(spacing: 10))
          : AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
        labels {
          Text(verbatim: option.title).font(display.ui(14, selected ? .semibold : .medium))
            .foregroundStyle(color).lineLimit(inlineDetails ? 1 : nil).truncationMode(.middle)
            .fixedSize(horizontal: false, vertical: !inlineDetails).layoutPriority(1)
          if let detail = option.detail {
            Text(verbatim: detail).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
              .lineLimit(1).truncationMode(.middle)
          }
        }
        Spacer(minLength: 0)
        if let family = option.fontSample {
          Text("Aa").font(.custom(family, fixedSize: 15)).accessibilityHidden(true)
        }
        if submenus.contains(option.id) {
          Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold))
            .foregroundStyle(Color.mantaMuted)
        }
        if selected {
          Image(systemName: "checkmark").font(.system(size: 13, weight: .bold))
            .foregroundStyle(display.accent.ink).frame(width: 16).accessibilityHidden(true)
        }
      }
      .padding(.horizontal, 12).padding(.vertical, 5)
      .frame(maxWidth: .infinity, minHeight: rowHeight(for: option))
      .contentShape(Rectangle())
    }
    .buttonStyle(DropdownRowStyle(selected: selected, highlighted: cursor == option))
    .disabled(!option.enabled).help(option.description)
    .accessibilityLabel(option.description).accessibilityAddTraits(selected ? .isSelected : [])
    .id(option.id)
  }
}

private struct DropdownRowStyle: ButtonStyle {
  @Environment(\.display) private var display
  @Environment(\.isEnabled) private var enabled
  @State private var hovering = false
  let selected: Bool
  let highlighted: Bool

  func makeBody(configuration: Configuration) -> some View {
    let shape = RoundedRectangle(cornerRadius: 8)
    configuration.label
      .background(
        selected ? display.accent.tint : (hovering && enabled ? Color.mantaSegments : .clear),
        in: shape)
      .overlay {
        if highlighted { shape.strokeBorder(display.accent.ink, lineWidth: 1.5) }
      }
      .opacity(enabled ? (configuration.isPressed ? 0.72 : 1) : 0.55)
      .onHover { hovering = $0 }
  }
}
