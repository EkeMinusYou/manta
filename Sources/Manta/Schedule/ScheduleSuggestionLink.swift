import SwiftUI

struct ScheduleSuggestionLink: View {
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var scheduler: Scheduler
  let conversation: String
  let messageID: String
  let suggestion: ScheduleSuggestion

  var body: some View {
    let draft = suggestion.draft(from: conversation, messageID: messageID, in: store.bots, mainBotID: store.mainBotID)
    let saved = scheduler.automations.first { $0.source == draft.source }
    let entry = saved ?? draft
    HStack {
      Button {
        if let saved { store.navigate(.schedule(saved.id)) }
        else { store.editSchedule(draft) }
      } label: {
        HStack(spacing: 13) {
          Image(systemName: "calendar.badge.clock").font(.system(size: 18))
            .foregroundStyle(display.accent.ink)
          VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: entry.name).font(display.ui(16, .semibold)).lineLimit(2)
            if case .cron = entry.recurrence {
              Text(entry.intervalLabel).font(display.ui(14, .medium)).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 8) {
              Text(saved == nil ? "予約案 · 初回" : entry.stateLabel)
              if let time = saved == nil ? entry.firstRun : entry.nextRunAt {
                Text(time, format: .dateTime.month().day().weekday().hour().minute())
                  .environment(\.timeZone, entry.calendar.timeZone)
                if Recurrence.presets.contains(entry.recurrence) { Text(entry.intervalLabel) }
              }
            }.font(display.ui(12, .medium)).foregroundStyle(Color.mantaMuted)
          }
          Spacer(minLength: 0)
          Text(saved == nil ? "案を確認" : "予約を見る").font(display.ui(14, .semibold))
            .foregroundStyle(display.accent.ink).fixedSize()
          Image(systemName: "chevron.right").font(.caption).foregroundStyle(display.accent.ink)
        }
        .padding(15).background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 12))
      }
      .mantaButtonStyle(DeskRowStyle()).frame(maxWidth: 680)
      Spacer(minLength: 0)
    }.padding(.leading, layout.compactHeight ? 14 : 43)
  }
}
