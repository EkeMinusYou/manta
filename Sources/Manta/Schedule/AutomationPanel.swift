import SwiftUI

extension Automation {
  func scheduleText(now: Date = Date(), local: TimeZone = .current) -> String {
    let date = nextRunAt ?? startsAt
    let calendar = self.calendar
    func part(_ component: Calendar.Component) -> Int { calendar.component(component, from: date) }
    let time = String(format: "%d:%02d", part(.hour), part(.minute))
    let zone = local == calendar.timeZone ? "" : "  " + timeZone
    let day: String = {
      if calendar.isDate(date, inSameDayAs: now) { return "今日" }
      if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now),
        calendar.isDate(date, inSameDayAs: tomorrow)
      {
        return "明日"
      }
      let year = part(.year) == calendar.component(.year, from: now) ? "" : "\(part(.year))/"
      return year + "\(part(.month))/\(part(.day))"
    }()
    if recurrence == .once { return "\(day) \(time)  ·  \(recurrence.title)" + zone }
    let weekday = ["日", "月", "火", "水", "木", "金", "土"][part(.weekday) - 1]
    let interval = recurrence == .weekly ? "毎週\(weekday)曜" : recurrence.title
    let scheduled = next(after: now)
    let prefix = scheduled == date ? "" : "\(day)  ·  "
    return prefix + interval + " " + time + zone
  }
}

struct AutomationPanel: View {
  @Environment(\.display) private var display
  @ObservedObject var scheduler: Scheduler
  @EnvironmentObject private var store: Store
  let botID: String
  @State private var editing: Automation?
  @State var showingHistory = false
  @State private var expanded: String?
  @State private var hovered: String?

  private var entries: [Automation] {
    scheduler.automations.filter { $0.botID == botID }.sorted {
      if $0.enabled != $1.enabled { return $0.enabled }
      return ($0.nextRunAt ?? .distantFuture) < ($1.nextRunAt ?? .distantFuture)
    }
  }

  var body: some View {
    let runs = scheduler.runs.reversed().filter { $0.botID == botID }
    let sorted = entries
    let upcoming = sorted.filter { $0.nextRunAt != nil }
    let finished = sorted.filter { $0.nextRunAt == nil }
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 16) {
        InspectorHeading(title: "予約", action: "予約を追加") {
          editing = Automation(botID: botID)
        }
        Button("すべてのスケジュール") { store.navigate(.schedules) }.mantaButtonStyle(.manta(.link))
        if let error = scheduler.error {
          Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(Color.mantaWarning)
        }
        if upcoming.isEmpty {
          Text("次の予約はありません。明日のリリース確認や、毎週の進捗報告を予約できます。")
            .lineSpacing(5).foregroundStyle(Color.mantaMuted).padding(.horizontal, 4)
          Button("予約を追加…") { editing = Automation(botID: botID) }
            .mantaButtonStyle(.manta(.secondary))
        } else {
          heading("次の実行")
          ForEach(upcoming) { entry in
            card(entry, last: runs.first { $0.automationID == entry.id })
          }
        }
        if !runs.isEmpty {
          Button {
            showingHistory.toggle()
          } label: {
            Label(showingHistory ? "実行履歴を閉じる" : "実行履歴を開く", systemImage: "clock.arrow.circlepath")
          }.mantaButtonStyle(.manta(.link)).padding(.top, 16)
          if showingHistory {
            ForEach(runs) { run in
              history(run)
              Hairline()
            }
          }
        }
        if !finished.isEmpty {
          heading("1回のみの予約")
          ForEach(finished) { entry in
            card(entry, last: runs.first { $0.automationID == entry.id })
          }
        }
      }.padding(.horizontal, 17).padding(.vertical, 20)
    }
    .mantaSheet(item: $editing) { value in
      AutomationEditor(value: value, scheduler: scheduler)
    }
  }

  private func heading(_ title: String) -> some View {
    Text(title).font(display.ui(12, .bold)).foregroundStyle(Color.mantaMuted)
      .accessibilityAddTraits(.isHeader).padding(.leading, 4).padding(.top, 14)
  }

  private func card(_ value: Automation, last: AutomationRun?) -> some View {
    let running = last != nil && last?.finishedAt == nil
    let schedule = value.scheduleText()
    return Button {
      store.navigate(.schedule(value.id))
    } label: {
      VStack(alignment: .leading, spacing: 15) {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
          Text(value.name).font(display.ui(16, .bold)).lineLimit(2).multilineTextAlignment(.leading)
          Spacer(minLength: 0)
          if running {
            Text("実行中").foregroundStyle(display.accent.ink).fixedSize()
          } else if value.nextRunAt == nil {
            Text("終了").foregroundStyle(Color.mantaMuted).fixedSize()
          } else if !value.enabled {
            Text("一時停止中").foregroundStyle(Color.mantaMuted).fixedSize()
          }
        }
        .font(display.ui(11, .medium))
        .padding(.trailing, value.nextRunAt == nil ? 0 : 49).frame(minHeight: 24)
        VStack(alignment: .leading, spacing: 14) {
          Label(schedule, systemImage: "clock").monospacedDigit()
            .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
          Label(value.project?.name ?? "Bot の会話", systemImage: "folder")
            .lineLimit(1).truncationMode(.middle)
        }.font(display.ui(13, .medium)).foregroundStyle(Color.mantaMuted)
        if value.nextRunAt == nil, let result = last?.result {
          Text(result).font(display.ui(13)).lineLimit(2).multilineTextAlignment(.leading)
        }
      }
      .padding(15).frame(maxWidth: .infinity, minHeight: 124, alignment: .topLeading)
      .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 12))
      .overlay {
        RoundedRectangle(cornerRadius: 12)
          .strokeBorder(hovered == value.id ? display.accent.ink : Color.mantaLine)
      }
      .contentShape(Rectangle())
    }
    .mantaButtonStyle(.plain)
    .onHover { inside in
      if inside { hovered = value.id } else if hovered == value.id { hovered = nil }
    }
    .help(([value.project?.path, "予約を開く"].compactMap { $0 }).joined(separator: "\n"))
    .accessibilityHint("予約を確認・編集")
    .overlay(alignment: .topTrailing) {
      if value.nextRunAt != nil {
        Toggle(
          value.name + "の予約を有効にする",
          isOn: Binding(get: { value.enabled }, set: { _ in store.toggleSchedule(value) })
        )
        .toggleStyle(MantaSwitch(showsLabel: false)).padding(.trailing, 16).padding(.top, 12)
      }
    }
  }

  private func history(_ run: AutomationRun) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Button {
        expanded = expanded == run.id ? nil : run.id
      } label: {
        HStack {
          Text(run.name).font(display.ui(14, .bold)).multilineTextAlignment(.leading)
          Spacer()
          Image(systemName: expanded == run.id ? "chevron.up" : "chevron.down")
        }.contentShape(Rectangle())
      }.mantaButtonStyle(.plain)
      Text(run.startedAt, format: .dateTime.year().month().day().hour().minute())
        .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
      if expanded == run.id {
        MessageBody(text: run.result ?? "実行中")
        Button("依頼と結果で開く") { store.navigate(.request(run.workID)) }.mantaButtonStyle(.manta(.link))
      } else {
        Text(run.result ?? "実行中").lineLimit(2).foregroundStyle(Color.mantaMuted)
      }
    }.padding(.horizontal, 4)
  }
}
