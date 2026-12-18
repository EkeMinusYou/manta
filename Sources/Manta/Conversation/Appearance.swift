import SwiftUI

extension Color {
  static let mantaAccent = pair(0x08796F, 0x71DBCA)
  static let mantaSidebar = pair(0xEEF4F4, 0x1F2527)
  static let mantaInspector = pair(0xF6F9F9, 0x22282A)
  static let mantaSurface = pair(0xFFFFFF, 0x191D1F)
  static let mantaCard = pair(0xFFFFFF, 0x2A3033)
  static let mantaLine = pair(0xDCE5E5, 0x394143)
  static let mantaMuted = pair(0x546A71, 0xA9BBC1)
  static let mantaSelected = pair(0xD2EBE7, 0x22443F)
  static let mantaTint = pair(0xE2F4F0, 0x203D3A)
  static let mantaSolid = pair(0x08796F, 0x0D736A)
  static let mantaWarning = pair(0x9B5505, 0xFFBC66)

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

struct BotAvatar: View {
  var size: CGFloat
  var colorIndex: Int = 0
  private static let palette: [(Color, Color)] = [
    (.pair(0xB8EADF, 0x8ADCCD), .pair(0x095D5A, 0x06413F)),
    (.pair(0xFFDFBF, 0xF1BB86), .pair(0x97471A, 0x723611)),
    (.pair(0xDDD9FF, 0xBAB2F2), .pair(0x4E4697, 0x373276)),
    (.pair(0xCCE7FA, 0xA0D2F4), .pair(0x235C86, 0x17486D)),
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

struct ActionStyle: ButtonStyle {
  @Environment(\.isEnabled) private var enabled
  var primary = false
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 13, weight: .semibold))
      .foregroundStyle(primary ? .white : Color.mantaAccent)
      .padding(.horizontal, 13)
      .frame(minHeight: 33)
      .background(
        primary ? Color.mantaSolid : Color.mantaTint, in: RoundedRectangle(cornerRadius: 9)
      )
      .opacity(enabled ? (configuration.isPressed ? 0.67 : 1) : 0.5)
      .contentShape(Rectangle())
  }
}

struct PanelButton: ButtonStyle {
  @State private var hover = false
  var selected = false
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(selected ? Color.mantaAccent : Color.mantaMuted)
      .font(.system(size: 13, weight: selected ? .semibold : .medium))
      .frame(minWidth: 28, minHeight: 30)
      .padding(.horizontal, 4)
      .background(
        selected
          ? .mantaTint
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
