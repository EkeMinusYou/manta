import AppKit
import SwiftUI

struct PanelDivider: View {
  @EnvironmentObject private var store: Store
  let side: PanelLayout.Side
  let panels: PanelLayout
  @Binding var resize: PanelLayout.Resize?

  var body: some View {
    DividerHandle(
      label: side == .sidebar ? "左サイドバーの幅" : "右サイドバーの幅",
      width: Int(panels.applying(resize)[side])
    ) { translation, ended in
      let initial = resize.flatMap { $0.side == side ? $0.initialWidth : nil } ?? panels[side]
      guard ended else {
        resize = PanelLayout.Resize(side: side, initialWidth: initial, translation: translation)
        return
      }
      resize = nil
      let width = panels.resized(side, from: initial, by: translation)[side]
      if width != panels[side] { savePanelWidth(Int(width), for: side) }
    } cancel: {
      if resize?.side == side { resize = nil }
    } reset: {
      savePanelWidth(nil, for: side)
    } adjust: { points in
      let delta = CGFloat(side == .sidebar ? points : -points)
      let width = panels.resized(side, from: panels[side], by: delta)[side]
      if width != panels[side] { savePanelWidth(Int(width), for: side) }
    }
    .zIndex(1)
  }

  private func savePanelWidth(_ width: Int?, for side: PanelLayout.Side) {
    var preferences = store.appearance
    switch side {
    case .sidebar:
      preferences.sidebarWidth = width ?? DisplayPreferences().sidebarWidth
    case .inspector:
      if let width {
        preferences.inspectorWidth = width
      } else {
        preferences.inspectorWidthOverride = nil
      }
    }
    store.setAppearance(preferences)
  }
}

private struct DividerHandle: View {
  @Environment(\.display) private var display
  @GestureState private var dragging = false
  @State private var hovered = false

  let label: String
  let width: Int
  let drag: (CGFloat, Bool) -> Void
  let cancel: () -> Void
  let reset: () -> Void
  let adjust: (Int) -> Void

  var body: some View {
    Color.mantaLine.frame(width: 1)
      .overlay {
        Rectangle()
          .fill(.clear)
          .frame(width: 12)
          .overlay {
            if hovered || dragging { display.accent.ink.frame(width: 2) }
          }
          .contentShape(Rectangle())
          .onHover { inside in
            hovered = inside
            updateCursor(resizing: inside || dragging)
          }
          .onTapGesture(count: 2, perform: reset)
          .simultaneousGesture(
            DragGesture(minimumDistance: 3, coordinateSpace: .named("windowContent"))
              .updating($dragging) { _, active, _ in active = true }
              .onChanged { drag($0.translation.width, false) }
              .onEnded { drag($0.translation.width, true) }
          )
      }
      .onChange(of: dragging) { _, active in
        updateCursor(resizing: hovered || active)
        if !active { cancel() }
      }
      .onDisappear {
        if hovered || dragging { updateCursor(resizing: false) }
        cancel()
      }
      .help("ドラッグで幅を調整 · ダブルクリックで既定に戻す")
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(label)
      .accessibilityValue("\(width) pt")
      .accessibilityAdjustableAction { direction in
        switch direction {
        case .increment: adjust(12)
        case .decrement: adjust(-12)
        @unknown default: break
        }
      }
      .accessibilityAction(named: "既定の幅に戻す", reset)
  }

  private func updateCursor(resizing: Bool) {
    (resizing ? NSCursor.resizeLeftRight : NSCursor.arrow).set()
  }
}
