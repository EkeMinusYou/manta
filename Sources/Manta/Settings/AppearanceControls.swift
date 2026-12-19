import SwiftUI

struct Segments<Value: Hashable>: View {
  @Environment(\.display) private var display
  let label: String
  @Binding var selection: Value
  let items: [(Value, String)]

  var body: some View {
    HStack(spacing: 0) {
      ForEach(items, id: \.0) { item, title in
        let selected = selection == item
        Button {
          selection = item
        } label: {
          Text(title)
            .font(display.ui(13, selected ? .bold : .medium))
            .foregroundStyle(selected ? display.accent.ink : Color.mantaMuted)
            .frame(maxWidth: .infinity, minHeight: 30)
            .background(selected ? Color.mantaCard : .clear, in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
      }
    }.padding(3).background(Color.mantaSegments, in: RoundedRectangle(cornerRadius: 9))
      .accessibilityElement(children: .contain).accessibilityLabel(label)
  }
}

struct Swatches: View {
  @Binding var selection: DisplayPreferences.Accent

  var body: some View {
    HStack(spacing: 17) {
      ForEach(DisplayPreferences.Accent.allCases, id: \.self) { color in
        Button {
          selection = color
        } label: {
          Circle().fill(color.solid).frame(width: 28, height: 28)
            .overlay {
              if selection == color {
                Image(systemName: "checkmark").font(.system(size: 13, weight: .semibold))
                  .foregroundStyle(.white)
              }
            }
        }.buttonStyle(.plain).accessibilityLabel(color.name).help(color.name)
          .accessibilityAddTraits(selection == color ? .isSelected : [])
      }
    }
  }
}

struct NumberField: View {
  @Environment(\.display) private var display
  let label: String
  @Binding var value: Int
  let range: ClosedRange<Int>
  var step = 1
  let unit: String

  private var description: String {
    unit.isEmpty ? String(format: "%.2f", Double(value) / 100) : "\(value) \(unit)"
  }

  var body: some View {
    HStack(spacing: 0) {
      control(-step)
      Text(description).font(display.ui(14, .medium).monospacedDigit())
        .lineLimit(1).minimumScaleFactor(0.8).frame(maxWidth: .infinity)
      control(step)
    }
    .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 8))
    .overlay {
      RoundedRectangle(cornerRadius: 8).strokeBorder(Color.mantaLine).allowsHitTesting(false)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label).accessibilityValue(description)
    .accessibilityAdjustableAction { direction in
      adjust(direction == .increment ? step : -step)
    }
  }

  private func adjust(_ delta: Int) {
    value = min(range.upperBound, max(range.lowerBound, value + delta))
  }

  private func control(_ delta: Int) -> some View {
    Button {
      adjust(delta)
    } label: {
      Image(systemName: delta > 0 ? "plus" : "minus")
        .font(.system(size: 13, weight: .medium)).foregroundStyle(Color.mantaMuted)
        .frame(width: 34, height: 36).contentShape(Rectangle())
    }.buttonStyle(.plain).buttonRepeatBehavior(.enabled)
      .disabled(delta > 0 ? value == range.upperBound : value == range.lowerBound)
      .accessibilityLabel(label + (delta > 0 ? "を増やす" : "を減らす"))
  }
}

struct ThemeThumbnail: View {
  @Environment(\.display) private var display
  let mode: DisplayPreferences.Theme

  var body: some View {
    Canvas { context, size in
      context.scaleBy(x: size.width / 166, y: size.height / 90)
      func bar(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ color: Color) {
        let path = Path(
          roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerRadius: min(5, h / 2))
        context.fill(path, with: .color(color))
      }
      let dark = mode != .light
      let sidebar = mode == .dark
      let line =
        dark ? Color(red: 0.51, green: 0.59, blue: 0.60) : Color(red: 0.65, green: 0.73, blue: 0.73)
      let panel = Color(red: 0.91, green: 0.95, blue: 0.95)
      let slate = Color(red: 0.21, green: 0.25, blue: 0.28)
      bar(0, 0, 166, 90, dark ? Color(red: 0.13, green: 0.16, blue: 0.18) : .white)
      if mode == .system { bar(0, 0, 83, 90, .white) }
      bar(0, 0, 48, 90, sidebar ? slate : panel)
      for x in [10, 18, 26] { bar(CGFloat(x), 11, 4, 4, line) }
      bar(9, 27, 32, 12, display.accent.solid.opacity(sidebar ? 0.9 : 0.28))
      bar(9, 46, 24, 4, line)
      bar(9, 58, 27, 4, line)
      bar(59, 12, 10, 10, display.accent.solid)
      bar(76, 15, 39, 4, line)
      bar(92, 32, 58, 11, display.accent.solid.opacity(dark ? 0.9 : 0.25))
      bar(59, 52, 71, 4, line)
      bar(59, 62, 50, 4, line)
      bar(59, 73, 91, 7, dark ? slate : panel)
    }.accessibilityHidden(true)
  }
}

struct FontChoice: View {
  let label: String
  let placeholder: String
  @Binding var name: String
  var monospaced = false
  @State private var choosing = false

  var body: some View {
    Button {
      choosing = true
    } label: {
      FieldLabel(text: name.isEmpty ? placeholder : name)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label).accessibilityValue(name.isEmpty ? placeholder : name)
    .popover(isPresented: $choosing) {
      FontList(placeholder: placeholder, name: $name, monospaced: monospaced)
    }
  }
}

struct FontList: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.display) private var display
  let placeholder: String
  @Binding var name: String
  let monospaced: Bool
  @State private var query = ""
  @FocusState private var focused: Bool

  private static let families = NSFontManager.shared.availableFontFamilies
    .filter { !$0.hasPrefix(".") }.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
  private static let fixed = families.filter {
    NSFontManager.shared.font(withFamily: $0, traits: [], weight: 5, size: 13)?.isFixedPitch == true
  }

  private var choices: [String] {
    let names = monospaced ? Self.fixed : Self.families
    return query.isEmpty ? names : names.filter { $0.localizedCaseInsensitiveContains(query) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      TextField("フォントを検索", text: $query)
        .textFieldStyle(.plain).fieldBorder(focused: focused).focused($focused)
        .onSubmit { if let first = choices.first { choose(first) } }
      let options = choices
      row("")
      Hairline()
      ScrollView {
        LazyVStack(spacing: 1) {
          ForEach(options, id: \.self) { row($0) }
          if options.isEmpty { Text("該当するフォントがありません。").foregroundStyle(Color.mantaMuted) }
        }
      }
    }.padding(14).frame(width: 315, height: 335)
      .background(Color.mantaSurface).onAppear { focused = true }
  }

  private func row(_ family: String) -> some View {
    Button {
      choose(family)
    } label: {
      HStack {
        Image(systemName: "checkmark").opacity(family == name ? 1 : 0)
          .foregroundStyle(display.accent.ink)
        Text(family.isEmpty ? placeholder : family).lineLimit(1).truncationMode(.middle)
        Spacer()
        if !family.isEmpty { Text("Aa").font(.custom(family, fixedSize: 15)) }
      }
      .padding(.horizontal, 9).frame(height: 32)
      .background(
        family == name ? display.accent.tint : .clear, in: RoundedRectangle(cornerRadius: 7)
      )
      .contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityAddTraits(family == name ? .isSelected : [])
  }

  private func choose(_ family: String) {
    name = family
    dismiss()
  }
}

extension DisplayPreferences.Material {
  var title: String {
    switch self {
    case .sidebar: "サイドバー"
    case .window: "ウィンドウ下"
    case .menu: "メニュー"
    case .popover: "ポップオーバー"
    }
  }
}

struct SidebarBackground: View {
  @Environment(\.display) private var display
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  var body: some View {
    switch display.sidebar {
    case .standard: Color.mantaSidebar
    case .tinted:
      Color.mantaSurface.overlay(
        display.sidebarColor.ink.opacity(Double(display.sidebarStrength) / 100))
    case .translucent:
      if display.reduceEffects || reduceTransparency {
        Color.mantaSidebar
      } else {
        SidebarMaterial(material: display.material)
      }
    }
  }
}

private struct SidebarMaterial: NSViewRepresentable {
  let material: DisplayPreferences.Material

  func makeNSView(context: Context) -> NSVisualEffectView {
    let view = NSVisualEffectView()
    view.blendingMode = .behindWindow
    view.state = .followsWindowActiveState
    return view
  }

  func updateNSView(_ view: NSVisualEffectView, context: Context) {
    switch material {
    case .sidebar: view.material = .sidebar
    case .window: view.material = .underWindowBackground
    case .menu: view.material = .menu
    case .popover: view.material = .popover
    }
  }
}
