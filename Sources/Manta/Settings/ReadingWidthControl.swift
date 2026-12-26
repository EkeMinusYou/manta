import SwiftUI

@Observable final class ConversationViewport {
  var width: CGFloat = 0
}

struct ReadingWidthValue: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display

  var body: some View {
    let space = store.viewport.width
    let width = ConversationLayout(width: space, preference: store.readingWidth).columnWidth
    Group {
      if space > 0 {
        Text("\(Int(width.rounded())) pt")
      } else {
        Text("ウインドウに合わせる")
      }
    }
    .font(display.ui(13, .medium).monospacedDigit())
    .foregroundStyle(Color.mantaMuted)
    .help("現在の会話の幅です。ウインドウやサイドバーの幅に応じて変わります。")
  }
}

struct ReadingWidthControl: View {
  typealias Width = DisplayPreferences.Width
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display

  var body: some View {
    VStack(spacing: 4) {
      Segments(
        label: "読み幅", selection: Binding(get: { store.readingWidth }, set: store.setReadingWidth),
        items: [(.narrow, "狭い"), (.standard, "自動"), (.wide, "広い"), (.full, "全幅")])
      HStack(spacing: 9) {
        step(-1)
        Slider(
          value: Binding(
            get: { Double(store.readingWidth.position) },
            set: { store.setReadingWidth(Width(position: Int($0.rounded()))) }),
          in: Double(Width.range.lowerBound)...Double(Width.range.upperBound),
          onEditingChanged: store.editReadingWidth
        )
        .tint(display.accent.solid)
        .accessibilityLabel("読み幅の微調整")
        .accessibilityValue("\(store.readingWidth.position) / \(Width.range.upperBound)")
        step(1)
      }.frame(height: 30)
    }
    .onDisappear { store.editReadingWidth(false) }
  }

  private func step(_ delta: Int) -> some View {
    let next = Width(position: store.readingWidth.position + delta)
    let title = delta < 0 ? "読み幅を狭める" : "読み幅を広げる"
    return Button {
      store.setReadingWidth(Width(position: store.readingWidth.position + delta))
    } label: {
      Image(systemName: delta < 0 ? "minus" : "plus")
        .font(.system(size: 13, weight: .medium))
        .frame(width: 30, height: 30).contentShape(Rectangle())
    }
    .mantaButtonStyle(.borderless)
    .buttonRepeatBehavior(.enabled)
    .disabled(store.readingWidth == next)
    .help(title).accessibilityLabel(title)
  }
}

struct ReadingWidthPopover: View {
  @Environment(\.dismiss) private var dismiss
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        Text("読み幅").font(display.ui(17, .bold))
        Spacer()
        ReadingWidthValue()
        Button { dismiss() } label: { Image(systemName: "xmark") }
          .mantaButtonStyle(PanelButton()).help("閉じる").accessibilityLabel("閉じる")
          .keyboardShortcut(.cancelAction)
      }
      ReadingWidthControl()
      if store.viewport.width <= 790 {
        Text("現在は会話の幅に合わせて表示しています。画面を広げると調整が反映されます。")
          .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .padding(.horizontal, 18).padding(.top, 6).padding(.bottom, 20)
    .frame(width: 356).background(Color.mantaSurface)
  }
}
