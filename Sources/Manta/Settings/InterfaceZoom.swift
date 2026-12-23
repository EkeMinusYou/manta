import SwiftUI

enum InterfaceZoom: CaseIterable {
  case increase, decrease, reset

  var title: String {
    switch self {
    case .increase: "画面全体を拡大"
    case .decrease: "画面全体を縮小"
    case .reset: "画面の倍率を標準に戻す"
    }
  }

  var key: KeyEquivalent {
    switch self {
    case .increase: "+"
    case .decrease: "-"
    case .reset: "0"
    }
  }

  static func shortcut(_ characters: String?, flags: NSEvent.ModifierFlags) -> Self? {
    let modifiers = flags.intersection([.control, .command, .option, .shift])
    guard modifiers == .control || modifiers == [.control, .shift] else { return nil }
    switch characters {
    case "+", "＋", "=": return .increase
    case "-", "−", "－": return .decrease
    case "0" where modifiers == .control: return .reset
    default: return nil
    }
  }

  func applying(to percent: Int) -> Int {
    let range = DisplayPreferences.zoomRange
    switch self {
    case .increase: return min(range.upperBound, percent + 10)
    case .decrease: return max(range.lowerBound, percent - 10)
    case .reset: return 100
    }
  }
}

extension Store {
  func zoom(_ action: InterfaceZoom) {
    var value = appearance
    value.zoomPercent = action.applying(to: value.zoomPercent)
    setAppearance(value)
  }
}

// Propose logical points to the content and report its scaled size to the window.
private struct ZoomLayout: Layout {
  let factor: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard let child = subviews.first else { return .zero }
    let size = child.sizeThatFits(ProposedViewSize(
      width: proposal.width.map { $0 / factor }, height: proposal.height.map { $0 / factor }))
    return CGSize(width: size.width * factor, height: size.height * factor)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: bounds.origin, anchor: .topLeading,
      proposal: ProposedViewSize(width: bounds.width / factor, height: bounds.height / factor))
  }
}

extension View {
  func interfaceZoom(_ factor: CGFloat) -> some View {
    ZoomLayout(factor: factor) {
      self.scaleEffect(factor, anchor: .topLeading)
    }
  }
}

// Sheets and popovers have separate hosting roots and need their own transform.
private struct ZoomedPresentation<Content: View>: View {
  @Environment(\.display) private var display
  @ViewBuilder let content: () -> Content

  var body: some View {
    ZStack { content() }.interfaceZoom(display.zoomFactor)
  }
}

extension View {
  func mantaSheet<V: View>(isPresented: Binding<Bool>, @ViewBuilder content: @escaping () -> V) -> some View {
    sheet(isPresented: isPresented) { ZoomedPresentation(content: content) }
  }

  func mantaSheet<Item: Identifiable, V: View>(item: Binding<Item?>,
    @ViewBuilder content: @escaping (Item) -> V) -> some View {
    sheet(item: item) { item in ZoomedPresentation { content(item) } }
  }

  func mantaPopover<V: View>(isPresented: Binding<Bool>, arrowEdge: Edge = .top,
    @ViewBuilder content: @escaping () -> V) -> some View {
    popover(isPresented: isPresented, arrowEdge: arrowEdge) { ZoomedPresentation(content: content) }
  }

  func mantaPopover<Item: Identifiable, V: View>(item: Binding<Item?>, arrowEdge: Edge,
    @ViewBuilder content: @escaping (Item) -> V) -> some View {
    popover(item: item, arrowEdge: arrowEdge) { item in ZoomedPresentation { content(item) } }
  }
}
