import SwiftUI

extension EnvironmentValues {
  @Entry var display = DisplayPreferences()
  @Entry var conversationLayout = ConversationLayout(width: 700, preference: .standard)
}

struct ConversationLayout {
  let columnWidth: CGFloat
  let bubbleWidth: CGFloat
  let compactHeight: Bool

  init(width: CGFloat, height: CGFloat = .infinity, preference: DisplayPreferences.Width) {
    compactHeight = height < 720
    let width = max(0, width)
    let extra = max(0, width - 900)
    let narrow = min(790, width)
    let standard = width - (extra * 0.20).rounded()
    let wide = width - (extra * 0.08).rounded()
    let bubbleInset: CGFloat = 125
    func stop(_ preset: DisplayPreferences.Width, _ column: CGFloat, _ bubble: CGFloat)
      -> (position: Int, column: CGFloat, bubble: CGFloat)
    {
      (preset.position, column, min(max(0, column - bubbleInset), bubble))
    }
    let stops = [
      stop(.narrow, narrow, 466),
      stop(.standard, standard, max(466, ((standard - 70) * 0.735).rounded())),
      stop(.wide, wide, max(655, ((wide - 70) * 0.85).rounded())),
      stop(.full, width, width),
    ]
    let index = stops.dropFirst().firstIndex { preference.position <= $0.position }
      ?? (stops.count - 1)
    let lower = stops[index - 1]
    let upper = stops[index]
    let interval = CGFloat(upper.position - lower.position)
    let fraction = CGFloat(preference.position - lower.position) / interval
    func interpolate(_ start: CGFloat, _ end: CGFloat) -> CGFloat {
      if fraction == 0 { return start }
      if fraction == 1 { return end }
      return min(end, max(start, (start + (end - start) * fraction).rounded()))
    }
    let column = interpolate(lower.column, upper.column)
    columnWidth = column
    bubbleWidth = min(max(0, column - bubbleInset), interpolate(lower.bubble, upper.bubble))
  }
}

extension Color {
  static let mantaInk = pair(0x1B2D32, 0xE1EDED)
  static let mantaSidebar = pair(0xEFF4F4, 0x1F2527)
  static let mantaSearch = pair(0xE3EBEB, 0x282F31)
  static let mantaSegments = pair(0xECF2F2, 0x1F2527)
  static let mantaSettings = pair(0xF2F7F7, 0x20272A)
  static let mantaInspector = pair(0xF6F9F9, 0x22282A)
  static let mantaSurface = pair(0xFFFFFF, 0x191D1F)
  static let mantaCard = pair(0xFFFFFF, 0x2A3033)
  static let mantaLine = pair(0xD8E3E4, 0x414B4F)
  static let mantaMuted = pair(0x536B71, 0xADBDC3)
  static let mantaWarning = pair(0x925008, 0xFFBC66)
  static let mantaCaution = pair(0xFFF7E8, 0x403323)

  static func pair(_ day: Int, _ night: Int) -> Color {
    Color(
      nsColor: NSColor(name: nil) { appearance in
        let rgb = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? night : day
        return NSColor(
          srgbRed: CGFloat(rgb >> 16) / 255,
          green: CGFloat((rgb >> 8) & 255) / 255,
          blue: CGFloat(rgb & 255) / 255, alpha: 1)
      })
  }
}

extension DisplayPreferences.Accent {
  var name: String {
    switch self {
    case .teal: "青緑"
    case .blue: "ブルー"
    case .violet: "バイオレット"
    case .rose: "ローズ"
    case .orange: "オレンジ"
    case .slate: "スレート"
    }
  }

  var solid: Color {
    switch self {
    case .teal: .pair(0x08796F, 0x0D736A)
    case .blue: .pair(0x2166B2, 0x2166B2)
    case .violet: .pair(0x6853BD, 0x6853BD)
    case .rose: .pair(0xAB4274, 0xAB4274)
    case .orange: .pair(0xA44B2A, 0xA44B2A)
    case .slate: .pair(0x486071, 0x486071)
    }
  }

  var ink: Color {
    switch self {
    case .teal: .pair(0x08796F, 0x71DBCA)
    case .blue: .pair(0x2166B2, 0x8EC2FF)
    case .violet: .pair(0x6853BD, 0xC1B2FF)
    case .rose: .pair(0xAB4274, 0xFFA2CD)
    case .orange: .pair(0xA44B2A, 0xFFBD94)
    case .slate: .pair(0x486071, 0xB7CBDC)
    }
  }

  var tint: Color {
    switch self {
    case .teal: .pair(0xDEF3EF, 0x203D3A)
    case .blue: .pair(0xE2EFFD, 0x20364E)
    case .violet: .pair(0xEEE9FD, 0x373052)
    case .rose: .pair(0xFCE6F0, 0x482C3C)
    case .orange: .pair(0xFBEADF, 0x4A3027)
    case .slate: .pair(0xE6EEF2, 0x293B45)
    }
  }

  var bubble: Color {
    self == .teal ? .pair(0xE1F3F0, 0x203D3A) : tint
  }
}

extension DisplayPreferences {
  var scheme: ColorScheme? {
    switch theme {
    case .light: .light
    case .dark: .dark
    case .system: nil
    }
  }

  func ui(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
    let pt = size * CGFloat(uiScale) / 100
    return appFont.isEmpty
      ? .system(size: pt, weight: weight) : .custom(appFont, fixedSize: pt).weight(weight)
  }

  var chatFont: Font {
    let family = font.isEmpty ? appFont : font
    let pt = CGFloat(fontSize)
    return family.isEmpty ? .system(size: pt) : .custom(family, fixedSize: pt)
  }

  var monospace: Font {
    let pt = CGFloat(codeSize)
    return codeFont.isEmpty
      ? .system(size: pt, design: .monospaced) : .custom(codeFont, fixedSize: pt)
  }

  var textColor: Color {
    if contrast == 100 { return .mantaInk }
    let darken = Double(contrast - 100) / 50
    return darken > 0
      ? .mantaInk.mix(with: .pair(0x000000, 0xFFFFFF), by: darken)
      : .mantaInk.mix(with: .mantaSurface, by: -darken * 0.32)
  }

  var lineSpacing: CGFloat { CGFloat(fontSize) * CGFloat(lineHeight - 120) / 100 }
  var messageSpacing: CGFloat {
    switch spacing {
    case .compact: 16
    case .standard: 24
    case .spacious: 40
    }
  }
  var sidebarSelection: Color {
    sidebar == .standard && accent == .teal
      ? .pair(0xD0E9E5, 0x293939) : accent.ink.opacity(0.12)
  }
}

extension View {
  func mantaStyle(_ value: DisplayPreferences) -> some View {
    self.environment(\.display, value)
      .font(value.ui(14, .medium))
      .foregroundStyle(Color.mantaInk)
      .tint(value.accent.ink)
      .preferredColorScheme(value.scheme)
      .transaction { transaction in
        if value.reduceEffects {
          transaction.animation = nil
          transaction.disablesAnimations = true
        }
      }
  }
}

struct MantaButtonStyle: ButtonStyle {
  enum Role { case primary, secondary, outline, plain, link, destructive }
  @Environment(\.display) private var display
  @Environment(\.isEnabled) private var enabled
  @Environment(\.controlSize) private var size
  @State private var hover = false
  let role: Role
  var minWidth: CGFloat = 0

  private var foreground: Color {
    switch role {
    case .primary, .destructive: .white
    case .secondary, .link: display.accent.ink
    case .outline, .plain: .mantaInk
    }
  }
  private var fill: Color {
    switch role {
    case .primary: display.accent.solid
    case .destructive: .pair(0xAD3434, 0xAF3939)
    case .secondary: display.accent.tint
    case .outline: .mantaCard
    case .plain, .link: .clear
    }
  }

  func makeBody(configuration: Configuration) -> some View {
    let shape = RoundedRectangle(cornerRadius: 8)
    return configuration.label
      .font(display.ui(role == .link ? 13 : 14, role == .plain ? .medium : .semibold))
      .foregroundStyle(foreground)
      .padding(.horizontal, role == .link ? 5 : (size == .small ? 6 : 14))
      .frame(minWidth: minWidth, minHeight: role == .link ? 26 : 34)
      .background(fill, in: shape)
      .overlay {
        if role == .outline { shape.strokeBorder(Color.mantaLine) }
        if hover && enabled { shape.fill(foreground.opacity(0.07)) }
      }
      .opacity(enabled ? (configuration.isPressed ? 0.72 : 1) : 0.58)
      .contentShape(Rectangle())
      .onHover { hover = $0 }
  }
}

extension ButtonStyle where Self == MantaButtonStyle {
  static func manta(_ role: MantaButtonStyle.Role, width: CGFloat = 0) -> Self {
    MantaButtonStyle(role: role, minWidth: width)
  }
}

struct BotAvatar: View {
  var size: CGFloat
  var colorIndex: Int = 0
  private static let palette: [(Color, Color)] = [
    (.pair(0xB8EADF, 0x8ADCCD), .pair(0x095D5A, 0x06413F)),
    (.pair(0xFFDAB8, 0xF1BB86), .pair(0x97471A, 0x723611)),
    (.pair(0xD6D6FC, 0xBAB2F2), .pair(0x4E4697, 0x373276)),
    (.pair(0xC8E5FA, 0xA0D2F4), .pair(0x235C86, 0x17486D)),
  ]
  var body: some View {
    let (base, face) = Self.palette[max(0, colorIndex) % Self.palette.count]
    ZStack {
      RoundedRectangle(cornerRadius: size * 0.34).fill(base)
      ForEach([-1.0, 1.0], id: \.self) { side in
        Capsule().fill(face).frame(width: size * 0.10, height: size * 0.22)
          .offset(x: size * side * 0.2, y: -size * 0.19)
      }
      RoundedRectangle(cornerRadius: size * 0.17).fill(face)
        .frame(width: size * 0.65, height: size * 0.43)
        .overlay {
          HStack(spacing: size * 0.18) {
            Capsule().fill(.white)
            Capsule().fill(.white)
          }.frame(width: size * 0.32, height: size * 0.135)
        }
        .offset(y: size * 0.04)
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

struct PanelButton: ButtonStyle {
  @Environment(\.display) private var display
  @State private var hover = false
  var selected = false
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(selected ? display.accent.ink : Color.mantaMuted)
      .font(display.ui(13, selected ? .bold : .medium))
      .frame(minWidth: 28, minHeight: 36)
      .padding(.horizontal, 4)
      .background(
        selected
          ? display.accent.tint
          : (hover || configuration.isPressed ? Color.secondary.opacity(0.12) : .clear),
        in: RoundedRectangle(cornerRadius: 8)
      )
      .contentShape(Rectangle())
      .onHover { hover = $0 }
  }
}

struct Hairline: View {
  var vertical = false
  var body: some View {
    Color.mantaLine.frame(width: vertical ? 1 : nil, height: vertical ? nil : 1)
  }
}
