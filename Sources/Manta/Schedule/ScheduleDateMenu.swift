import SwiftUI

struct ScheduleDateMenu: View {
  @Binding var date: Date
  let calendar: Calendar
  let zone: String

  var body: some View {
    let value = ScheduleDateDraft(date: date, calendar: calendar)
    DropdownButton(
      label: "開始日時", value: value.day + "  " + value.time, detail: zone, symbol: "calendar"
    ) { _ in
      ScheduleDatePanel(draft: value, zone: zone) { date = $0 }
    }
  }
}

struct ScheduleDatePanel: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @State var draft: ScheduleDateDraft
  let zone: String
  var now = Date()
  let save: (Date) -> Void
  @FocusState private var focus: Part?
  private enum Part { case day, time }

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 10) {
        Text(draft.monthTitle).font(display.ui(16, .bold))
        Spacer()
        Button("今日") { draft.choose(now) }.mantaButtonStyle(.manta(.link))
        navigation(-1, label: "前の月")
        navigation(1, label: "次の月")
      }.frame(height: 32)
      calendarGrid.padding(.top, 10).padding(.bottom, 12)
      HStack(spacing: 10) {
        entry(.day, text: $draft.day, symbol: "calendar", label: "日付", example: "YYYY/MM/DD")
          .onChange(of: draft.day) { draft.showSelection() }
        entry(.time, text: $draft.time, symbol: "clock", label: "時刻", example: "HH:mm")
          .frame(width: 119)
      }
      Group {
        if draft.selectedDay == nil {
          Text("日付を年/月/日の順で入力してください。").foregroundStyle(Color.mantaWarning)
        } else if draft.result == nil {
          Text("この地域で有効な時刻を入力してください。").foregroundStyle(Color.mantaWarning)
        } else {
          Text(verbatim: zone).foregroundStyle(Color.mantaMuted)
        }
      }.font(display.ui(12)).frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
      Hairline().padding(.top, 8).padding(.bottom, 18)
      HStack {
        Spacer()
        Button("キャンセル") { dismiss() }.mantaButtonStyle(.manta(.plain))
          .keyboardShortcut(.cancelAction)
        Button("決定") { commit() }.mantaButtonStyle(.manta(.primary, width: 88))
          .disabled(draft.result == nil)
      }
    }.padding(16).frame(width: 336).background(Color.mantaSurface)
  }

  private var calendarGrid: some View {
    let selected = draft.selectedDay
    let calendar = draft.calendar
    let columns = Array(repeating: GridItem(.flexible(), spacing: 0), count: 7)
    return LazyVGrid(columns: columns, spacing: 2) {
      ForEach(draft.weekdays, id: \.self) { name in
        Text(name).font(display.ui(12, .semibold)).foregroundStyle(Color.mantaMuted)
          .frame(height: 28)
      }
      ForEach(Array(draft.cells.enumerated()), id: \.offset) { _, date in
        if let date {
          let chosen = selected.map { calendar.isDate(date, inSameDayAs: $0) } ?? false
          let today = calendar.isDate(date, inSameDayAs: now)
          Button {
            draft.choose(date)
          } label: {
            Text(String(calendar.component(.day, from: date)))
              .font(display.ui(14, chosen || today ? .bold : .medium)).monospacedDigit()
              .frame(width: 32, height: 32).contentShape(Rectangle())
          }
          .mantaButtonStyle(DayButton(chosen: chosen, today: today))
          .accessibilityLabel(draft.monthTitle + "\(calendar.component(.day, from: date))日")
          .accessibilityAddTraits(chosen ? .isSelected : [])
        } else {
          Color.clear.frame(height: 32)
        }
      }
    }.padding(.horizontal, 5)
  }

  private func entry(
    _ part: Part, text: Binding<String>, symbol: String, label: String, example: String
  ) -> some View {
    HStack(spacing: 9) {
      Image(systemName: symbol).foregroundStyle(Color.mantaMuted).accessibilityHidden(true)
      TextField(example, text: text)
        .textFieldStyle(.plain).focused($focus, equals: part)
        .accessibilityLabel(label).accessibilityHint(example)
        .onSubmit {
          if part == .day { focus = .time } else { commit() }
        }
    }.font(display.ui(14, .medium).monospacedDigit()).fieldBorder(focused: focus == part)
  }

  private func navigation(_ offset: Int, label: String) -> some View {
    Button {
      draft.browse(offset)
    } label: {
      Image(systemName: offset < 0 ? "chevron.left" : "chevron.right")
    }.mantaButtonStyle(PanelButton()).accessibilityLabel(label).help(label)
  }

  private func commit() {
    guard let date = draft.result else { return }
    save(date)
    dismiss()
  }
}

private struct DayButton: ButtonStyle {
  @Environment(\.display) private var display
  let chosen: Bool
  let today: Bool
  @State private var hovering = false

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .foregroundStyle(chosen ? Color.white : (today ? display.accent.ink : Color.mantaInk))
      .background(
        chosen ? display.accent.solid : (today || hovering ? display.accent.tint : Color.clear),
        in: RoundedRectangle(cornerRadius: 9))
      .opacity(configuration.isPressed ? 0.75 : 1)
      .onHover { hovering = $0 }
  }
}
