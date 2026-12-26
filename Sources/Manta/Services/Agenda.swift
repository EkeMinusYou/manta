import SwiftUI

struct Agenda: View {
  @EnvironmentObject private var hub: ServiceHub
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display

  var body: some View {
    TimelineView(.everyMinute) { clock in
      let day = Calendar.current.date(byAdding: .day, value: store.agendaDay, to: clock.date) ?? clock.date
      let entries = hub.events(on: day)
      let next = entries.first { !$0.allDay && $0.date > clock.date }
      VStack(alignment: .leading, spacing: 18) {
        HStack {
          if store.agendaDay == 0 {
            DeskTitle("今日の予定", size: 20)
          } else {
            Text(day, format: .dateTime.month().day().weekday()).font(display.ui(18, .bold))
          }
          Spacer(minLength: 0)
          if !hub.connections(for: [.calendar]).isEmpty {
            Button { store.agendaDay -= 1 } label: { Image(systemName: "chevron.left") }
              .mantaButtonStyle(PanelButton()).disabled(store.agendaDay == 0).accessibilityLabel("前の日")
            Button { store.agendaDay += 1 } label: { Image(systemName: "chevron.right") }
              .mantaButtonStyle(PanelButton()).disabled(store.agendaDay == 6).accessibilityLabel("次の日")
          }
        }
        if hub.connections(for: [.calendar]).isEmpty {
          DeskNote("Google Calendar を連携すると、チャットの横で予定を確認できます。")
          Button("サービス連携を開く") { store.navigate(.services) }.mantaButtonStyle(.manta(.secondary))
          localReservations
        } else {
          ServiceWarnings(kinds: [.calendar])
          if let next, store.agendaDay == 0 {
            let minutes = Int(ceil(next.date.timeIntervalSince(clock.date) / 60))
            Label("次の予定まで \(minutes) 分", systemImage: "clock")
              .font(display.ui(17, .bold)).foregroundStyle(display.accent.ink)
              .padding(.horizontal, 15).frame(maxWidth: .infinity, minHeight: 68, alignment: .leading)
              .background(display.accent.tint, in: RoundedRectangle(cornerRadius: 12))
          }
          if entries.isEmpty && hub.connections(for: [.calendar]).allSatisfy({ hub.snapshots[$0.id]?.complete == true }) {
            DeskNote("この日の予定はありません。")
          }
          VStack(spacing: 0) {
            ForEach(entries) { entry in
              row(entry, next: next?.id == entry.id, day: day)
            }
          }
          Hairline()
          Label(TimeZone.current.identifier, systemImage: "globe")
            .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
          if store.agendaDay != 0 {
            Button("今日に戻る") { store.agendaDay = 0 }.mantaButtonStyle(.manta(.link))
          }
        }
      }
    }
  }

  @ViewBuilder private var localReservations: some View {
    if store.page != .schedules { UpcomingReservations() }
  }

  private func row(_ item: InboxItem, next: Bool, day: Date) -> some View {
    let end = item.end ?? item.date
    return Button {
      store.navigate(.external(item.id))
    } label: {
      HStack(alignment: .top, spacing: 13) {
        VStack(spacing: 5) {
          Circle().fill(next ? display.accent.ink : Color.mantaMuted.opacity(0.55))
            .frame(width: next ? 10 : 7, height: next ? 10 : 7)
          Color.mantaLine.frame(width: 1)
        }.frame(width: 10).padding(.top, 5)
        VStack(alignment: .leading, spacing: 7) {
          HStack(spacing: 8) {
            if item.allDay {
              Text("終日")
            } else {
              if Calendar.current.isDate(item.date, inSameDayAs: day) {
                Text(item.date, format: .dateTime.hour().minute())
              } else { Text("前日から") }
              if Calendar.current.isDate(end, inSameDayAs: day) {
                Text("–")
                Text(end, format: .dateTime.hour().minute())
              } else { Text("翌日まで") }
            }
            if item.tentative { Text("仮").foregroundStyle(Color.mantaWarning) }
          }.font(display.ui(15, .semibold)).monospacedDigit()
            .foregroundStyle(next ? display.accent.ink : Color.mantaMuted)
          Text(verbatim: item.title).font(display.ui(16, .semibold)).lineLimit(2)
          Text(verbatim: item.detail.isEmpty ? item.scope : item.detail)
            .font(display.ui(13)).foregroundStyle(Color.mantaMuted).lineLimit(1)
          if let review = hub.matching(item).first(where: { $0.kind == .review }) {
            Text("関連するレビュー　" + review.scope)
              .font(display.ui(12, .medium)).foregroundStyle(display.accent.ink).lineLimit(1)
          }
        }
        Spacer(minLength: 0)
        Image(systemName: "chevron.right").font(.caption2).foregroundStyle(Color.mantaMuted)
      }
      .padding(.vertical, 18).padding(.horizontal, 5).fixedSize(horizontal: false, vertical: true)
    }.mantaButtonStyle(DeskRowStyle())
  }
}

private struct UpcomingReservations: View {
  @EnvironmentObject private var scheduler: Scheduler
  @EnvironmentObject private var store: Store
  var body: some View {
    let entries = scheduler.automations.filter { $0.nextRunAt != nil && $0.enabled }
      .sorted { $0.nextRunAt ?? .distantFuture < $1.nextRunAt ?? .distantFuture }
    Hairline().padding(.vertical, 6)
    DeskTitle("次の予約", size: 17)
    if entries.isEmpty {
      DeskNote("予約された仕事はありません。")
      Button("仕事を予約") { store.editSchedule() }.mantaButtonStyle(.manta(.link))
    } else {
      ForEach(entries.prefix(3)) { entry in ScheduleRow(entry: entry, compact: true) }
      Button("スケジュールを開く") { store.navigate(.schedules) }.mantaButtonStyle(.manta(.link))
    }
  }
}
