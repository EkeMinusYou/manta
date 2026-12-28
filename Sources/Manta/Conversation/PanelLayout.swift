import Foundation

struct PanelLayout {
  enum Side {
    case sidebar, inspector

    var widths: ClosedRange<Int> {
      switch self {
      case .sidebar: DisplayPreferences.sidebarWidths
      case .inspector: DisplayPreferences.inspectorWidths
      }
    }
  }

  private static let minimumConversationWidth: CGFloat = 500
  private let windowWidth: CGFloat
  let compact: Bool
  private(set) var sidebar: CGFloat = 0
  private(set) var inspector: CGFloat = 0

  var conversation: CGFloat { windowWidth - sidebar - inspector }
  var sidebarCollapsed: Bool { compact && inspector > 0 }
  var compactHeader: Bool {
    compact || (sidebar == 0 && inspector > 0 && windowWidth < 1260)
  }

  init(
    width: CGFloat, sidebarVisible: Bool, inspectorVisible: Bool, preferences: DisplayPreferences
  ) {
    windowWidth = max(0, width)
    compact = width < 1080
    if sidebarVisible && !(compact && inspectorVisible) {
      let reserve = inspectorVisible ? CGFloat(DisplayPreferences.inspectorWidths.lowerBound) : 0
      sidebar = availableWidth(
        reserving: reserve, for: .sidebar, preferred: CGFloat(preferences.sidebarWidth))
    }
    if inspectorVisible {
      let preferred = preferences.inspectorWidthOverride ?? (compact ? 304 : preferences.inspectorWidth)
      inspector = availableWidth(reserving: sidebar, for: .inspector, preferred: CGFloat(preferred))
    }
  }

  subscript(_ side: Side) -> CGFloat {
    switch side {
    case .sidebar: sidebar
    case .inspector: inspector
    }
  }

  struct Resize {
    let side: Side
    let initialWidth: CGFloat
    let translation: CGFloat
  }

  func applying(_ resize: Resize?) -> Self {
    guard let resize else { return self }
    return resized(resize.side, from: resize.initialWidth, by: resize.translation)
  }

  // Settings always needs navigation, even when the conversation sidebar is hidden.
  static func settings(width: CGFloat, window: Self?, preferences: DisplayPreferences) -> Self {
    if let window, window.sidebar > 0 { return window }
    return Self(width: width, sidebarVisible: true, inspectorVisible: false, preferences: preferences)
  }

  func resized(_ side: Side, from initialWidth: CGFloat, by delta: CGFloat) -> Self {
    guard self[side] > 0 else { return self }
    var result = self
    switch side {
    case .sidebar:
      result.sidebar = availableWidth(reserving: inspector, for: side, preferred: initialWidth + delta)
    case .inspector:
      result.inspector = availableWidth(reserving: sidebar, for: side, preferred: initialWidth - delta)
    }
    return result
  }

  private func availableWidth(
    reserving fixedWidth: CGFloat, for side: Side, preferred: CGFloat
  ) -> CGFloat {
    let capacity = max(0, (windowWidth - Self.minimumConversationWidth - fixedWidth).rounded(.down))
    let bounded = min(
      CGFloat(side.widths.upperBound), max(CGFloat(side.widths.lowerBound), preferred.rounded()))
    return min(capacity, bounded)
  }
}
