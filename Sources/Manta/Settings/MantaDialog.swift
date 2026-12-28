import SwiftUI

struct MantaDialog {
  struct Action {
    let label: String
    var destructive = false
    var enabled = true
    let perform: () -> Void

    init(_ label: String, destructive: Bool = false, enabled: Bool = true, perform: @escaping () -> Void) {
      self.label = label
      self.destructive = destructive
      self.enabled = enabled
      self.perform = perform
    }
  }

  let title: String
  var icon = "questionmark.circle"
  var subject: String?
  var message = ""
  var destinations: [Action] = []
  var cancel = "キャンセル"
  var alternative: Action?
  var confirm: Action?
}

struct MantaDialogView: View {
  @Environment(\.display) private var display
  let dialog: MantaDialog
  let finish: (MantaDialog.Action?) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ViewThatFits(in: .vertical) {
        details.fixedSize(horizontal: false, vertical: true)
        ScrollView { details }.frame(height: 318)
      }.frame(maxHeight: 318).fixedSize(horizontal: false, vertical: true)
      Hairline()
      HStack(spacing: 8) {
        if let alternative = dialog.alternative { button(alternative) }
        Spacer(minLength: 0)
        Button(dialog.cancel) { finish(nil) }
          .mantaButtonStyle(.manta(.outline, width: 88)).keyboardShortcut(.cancelAction)
        if let confirm = dialog.confirm { button(confirm) }
      }.padding(.horizontal, 24).padding(.vertical, 17)
    }
    .frame(width: 480).foregroundStyle(Color.mantaInk).background(Color.mantaSurface)
  }

  private var details: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 13) {
        SettingsIcon(systemName: dialog.icon)
        Text(dialog.title).font(display.ui(20, .bold)).accessibilityAddTraits(.isHeader)
      }
      if let subject = dialog.subject {
        Text(verbatim: subject).font(display.ui(15, .semibold)).textSelection(.enabled)
      }
      if !dialog.message.isEmpty {
        Text(verbatim: dialog.message).font(display.ui(14)).lineSpacing(4)
          .foregroundStyle(Color.mantaMuted).textSelection(.enabled)
      }
      if !dialog.destinations.isEmpty {
        VStack(spacing: 8) {
          ForEach(dialog.destinations.indices, id: \.self) { index in
            let action = dialog.destinations[index]
            Button { finish(action) } label: {
              HStack {
                Text(action.label).lineLimit(2).truncationMode(.middle)
                Spacer()
                Text("設定を開く").fixedSize().foregroundStyle(display.accent.ink)
                Image(systemName: "chevron.right").foregroundStyle(display.accent.ink)
              }.frame(minHeight: 44)
            }.mantaButtonStyle(.manta(.outline)).help(action.label)
          }
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading).padding(24)
  }

  private func button(_ action: MantaDialog.Action) -> some View {
    Button(action.label) { finish(action) }
      .mantaButtonStyle(.manta(action.destructive ? .destructive : .primary, width: 88))
      .disabled(!action.enabled)
  }
}

private struct DialogPresenter: ViewModifier {
  @Environment(\.display) private var display
  @Binding var presented: Bool
  let dialog: () -> MantaDialog?
  @State private var pending: MantaDialog.Action?

  func body(content: Content) -> some View {
    content.sheet(isPresented: $presented, onDismiss: {
      // Navigation and error sheets must wait for the previous sheet to close.
      let action = pending
      pending = nil
      action?.perform()
    }) {
      if let value = dialog() {
        MantaDialogView(dialog: value) { action in
          pending = action
          presented = false
        }
        .interfaceZoom(display.zoomFactor)
        .presentationSizing(.fitted)
        .interactiveDismissDisabled()
      }
    }
  }
}

extension View {
  func mantaDialog(isPresented: Binding<Bool>, content: @escaping () -> MantaDialog) -> some View {
    modifier(DialogPresenter(presented: isPresented, dialog: content))
  }

  func mantaDialog<Item>(item: Binding<Item?>, content: @escaping (Item) -> MantaDialog) -> some View {
    modifier(DialogPresenter(presented: Binding(
      get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } }
    ), dialog: { item.wrappedValue.map(content) }))
  }
}
