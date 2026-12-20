import SwiftUI

extension View {
  func fieldBorder(focused: Bool = false, menu: Bool = false) -> some View {
    modifier(FieldBorder(focused: focused, menu: menu))
  }
}

private struct FieldBorder: ViewModifier {
  @Environment(\.display) private var display
  @Environment(\.isEnabled) private var enabled
  @State private var hover = false
  let focused: Bool
  let menu: Bool

  func body(content: Content) -> some View {
    let outline = RoundedRectangle(cornerRadius: 8)
    content
      .padding(.horizontal, 12)
      .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
      .background(menu ? Color.mantaInspector : Color.mantaCard, in: outline)
      .overlay {
        outline.strokeBorder(
          focused
            ? display.accent.ink : (hover && enabled ? Color.mantaMuted.opacity(0.7) : .mantaLine),
          lineWidth: focused ? 1.5 : 1)
      }
      .contentShape(Rectangle())
      .opacity(enabled ? 1 : 0.65)
      .onHover { hover = $0 }
  }
}

struct MantaField: ViewModifier {
  @FocusState private var focused: Bool
  @Environment(\.display) private var display

  func body(content: Content) -> some View {
    content.textFieldStyle(.plain)
      .font(display.ui(14, .medium))
      .focused($focused)
      .fieldBorder(focused: focused)
  }
}

struct FieldLabel: View {
  @Environment(\.display) private var display
  let text: String

  var body: some View {
    HStack(spacing: 6) {
      Text(text).lineLimit(1).truncationMode(.middle).font(display.ui(14, .medium))
        .foregroundStyle(Color.mantaInk)
      Spacer(minLength: 0)
      Image(systemName: "chevron.down")
        .font(.system(size: 12, weight: .medium)).foregroundStyle(Color.mantaMuted)
    }.fieldBorder(menu: true).help(text)
  }
}

struct ChoiceMenu<Value: Hashable, Options: View>: View {
  let label: String
  let value: String
  @Binding var selection: Value
  @ViewBuilder let options: () -> Options

  var body: some View {
    Menu {
      Picker(label, selection: $selection, content: options)
        .pickerStyle(.inline).labelsHidden()
    } label: {
      FieldLabel(text: value)
    }
    .menuStyle(.button).buttonStyle(.plain)
    .menuIndicator(.hidden)
    .accessibilityLabel(label)
    .accessibilityValue(value)
  }
}

extension EnvironmentValues {
  @Entry var settingsFieldWidth = 325.0
}

struct SettingsLine<Content: View>: View {
  @Environment(\.display) private var display
  @Environment(\.settingsFieldWidth) private var fieldWidth
  let title: String
  var heading = false
  @ViewBuilder var content: () -> Content

  var body: some View {
    HStack(spacing: 12) {
      Text(title).font(display.ui(heading ? 15 : 14, heading ? .bold : .medium))
      Spacer(minLength: 0)
      content().frame(width: fieldWidth)
    }
  }
}

struct SelectionBox: ToggleStyle {
  @Environment(\.display) private var display

  func makeBody(configuration: Configuration) -> some View {
    Button {
      configuration.isOn.toggle()
    } label: {
      HStack(spacing: 16) {
        RoundedRectangle(cornerRadius: 6)
          .fill(configuration.isOn ? display.accent.solid : Color.mantaCard)
          .overlay {
            if configuration.isOn {
              Image(systemName: "checkmark").font(.system(size: 12, weight: .bold))
                .foregroundStyle(.white)
            } else {
              RoundedRectangle(cornerRadius: 6)
                .strokeBorder(Color.mantaMuted.opacity(0.60))
            }
          }
          .frame(width: 22, height: 22)
          .accessibilityHidden(true)
        configuration.label
      }
      .padding(.horizontal, 17)
      .padding(.vertical, 8)
      .frame(maxWidth: .infinity, minHeight: 62, alignment: .leading)
      .contentShape(Rectangle())
    }
    .buttonStyle(SelectionRowButton(selected: configuration.isOn))
    .accessibilityRepresentation {
      Toggle(isOn: configuration.$isOn) { configuration.label }.toggleStyle(.checkbox)
    }
  }
}

private struct SelectionRowButton: ButtonStyle {
  @Environment(\.display) private var display
  @Environment(\.isEnabled) private var enabled
  @State private var hovering = false
  let selected: Bool

  func makeBody(configuration: Configuration) -> some View {
    let shape = RoundedRectangle(cornerRadius: 11)
    configuration.label
      .background(selected ? display.accent.tint : Color.mantaInspector, in: shape)
      .overlay {
        if hovering && enabled {
          shape.strokeBorder(display.accent.ink.opacity(0.45))
        }
      }
      .opacity(enabled ? (configuration.isPressed ? 0.75 : 1) : 0.58)
      .onHover { hovering = $0 }
  }
}

struct MantaSwitch: ToggleStyle {
  @Environment(\.display) private var display
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  var showsLabel = true

  func makeBody(configuration: Configuration) -> some View {
    Button {
      configuration.isOn.toggle()
    } label: {
      HStack {
        if showsLabel {
          configuration.label
          Spacer(minLength: 6)
        }
        Capsule().fill(configuration.isOn ? display.accent.solid : Color.mantaMuted.opacity(0.40))
          .frame(width: 36, height: 21)
          .overlay(alignment: configuration.isOn ? .trailing : .leading) {
            Circle().fill(.white).frame(width: 17, height: 17).padding(2)
          }
          .animation(
            reduceMotion || display.reduceEffects ? nil : .easeInOut(duration: 0.14),
            value: configuration.isOn)
      }.frame(minHeight: 30).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityRepresentation {
      Toggle(isOn: configuration.$isOn) { configuration.label }.toggleStyle(.switch)
    }
  }
}

struct SettingsIcon: View {
  @Environment(\.display) private var display
  let systemName: String
  var body: some View {
    Image(systemName: systemName)
      .font(.system(size: 17, weight: .medium)).foregroundStyle(display.accent.ink)
      .frame(width: 38, height: 38)
      .background(display.accent.tint, in: RoundedRectangle(cornerRadius: 10))
      .accessibilityHidden(true)
  }
}
