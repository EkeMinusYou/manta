import SwiftUI

extension Automation {
  var stateLabel: String {
    if nextRunAt == nil { return "終了" }
    if !assigned { return "担当なし" }
    return enabled ? "予約中" : "一時停止中"
  }

  var intervalLabel: String {
    if recurrence != .weekly { return recurrence.title }
    let day = calendar.component(.weekday, from: startsAt)
    return "毎週" + ["日", "月", "火", "水", "木", "金", "土"][day - 1] + "曜"
  }
}

struct SchedulesView: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var scheduler: Scheduler
  let hasInspector: Bool

  var body: some View {
    let entries = scheduler.automations.sorted {
      ($0.nextRunAt ?? .distantFuture, $0.id) < ($1.nextRunAt ?? .distantFuture, $1.id)
    }
    DeskScroll {
      HStack {
        DeskTitle("予約した仕事")
        Spacer()
        Button("実行履歴") {
          store.navigate(.requests)
          store.scheduledOnly = true
        }.mantaButtonStyle(.manta(.link))
      }
      if let error = scheduler.error { DeskNote(error, warning: true) }
      if entries.isEmpty && scheduler.error == nil {
        DeskNote("チャットで「毎週金曜の17時に週報をまとめて」と頼んでみましょう。\nBot が作った予約案を確認して登録できます。")
        Button("メインチャットを開く") { store.navigate(.chat) }.mantaButtonStyle(.manta(.link))
      }
      section("次の実行", entries.filter { $0.enabled && $0.nextRunAt != nil })
      section("停止中", entries.filter { !$0.enabled && $0.nextRunAt != nil })
      section("終了した予約", entries.filter { $0.nextRunAt == nil }.sorted { $0.startsAt > $1.startsAt })
      if !hasInspector {
        Hairline()
        Agenda()
      }
    }
  }

  @ViewBuilder private func section(_ name: String, _ entries: [Automation]) -> some View {
    if !entries.isEmpty {
      VStack(spacing: 0) {
        HStack(spacing: 22) {
          DeskLabel(name)
          Hairline()
        }
        ForEach(entries) { entry in ScheduleRow(entry: entry) }
      }
    }
  }
}

struct ScheduleRow: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  let entry: Automation
  var compact = false

  var body: some View {
    let name = store.bots.first { $0.id == entry.botID }?.name
    let paused = !entry.enabled && entry.nextRunAt != nil
    Button { store.navigate(.schedule(entry.id)) } label: {
      HStack(spacing: 15) {
        if !compact {
          Image(systemName: paused ? "pause" : "doc.text")
            .font(.system(size: 17, weight: .medium))
            .frame(width: 40, height: 40)
            .foregroundStyle(paused ? Color.mantaWarning : display.accent.ink)
            .background(paused ? Color.mantaCaution : display.accent.tint,
                        in: RoundedRectangle(cornerRadius: 11))
        }
        VStack(alignment: .leading, spacing: 9) {
          HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(verbatim: entry.name).font(display.ui(16, .bold)).lineLimit(2)
            Spacer(minLength: 0)
            if !compact && (paused || Recurrence.presets.contains(entry.recurrence)) {
              StatusPill(value: paused ? entry.stateLabel : entry.intervalLabel)
            }
          }
          if !compact, case .cron = entry.recurrence {
            Text(entry.intervalLabel).font(display.ui(14, .medium)).foregroundStyle(Color.mantaMuted)
              .fixedSize(horizontal: false, vertical: true)
          }
          Group {
            if let reason = entry.pauseReason {
              Text(reason).lineLimit(2)
            } else if let date = entry.nextRunAt {
              HStack(spacing: 6) {
                Text(date, format: .dateTime.month().day().weekday().hour().minute())
                  .environment(\.timeZone, entry.calendar.timeZone)
                if entry.calendar.timeZone != .current { Text(entry.timeZone) }
              }
            } else {
              Text("終了")
            }
          }.font(display.ui(14, .semibold)).monospacedDigit()
            .foregroundStyle(paused ? Color.mantaWarning : display.accent.ink)
          HStack(spacing: 15) {
            Text(name ?? "担当なし").font(display.ui(13, .medium))
            if !compact {
              Text(entry.project?.name ?? "Bot の会話").font(display.ui(12)).truncationMode(.middle)
            }
          }.foregroundStyle(Color.mantaMuted).lineLimit(1)
        }
        Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.mantaMuted)
      }
      .padding(.horizontal, compact ? 5 : 10).padding(.vertical, compact ? 12 : 22)
    }.mantaButtonStyle(DeskRowStyle())
      .overlay(alignment: .bottom) { Hairline().padding(.leading, compact ? 0 : 65) }
  }
}

struct ScheduleDetails: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var scheduler: Scheduler
  @Environment(\.display) private var display
  let id: String
  let hasInspector: Bool

  var body: some View {
    let history = scheduler.runs.reversed().filter { $0.automationID == id }
    DeskScroll {
      if let entry = scheduler.automations.first(where: { $0.id == id }) {
        HStack(alignment: .top) {
          DeskTitle(entry.name, size: 23)
          Spacer()
          StatusPill(value: entry.stateLabel)
        }
        if let error = scheduler.error { DeskNote(error, warning: true) }
        if let date = entry.nextRunAt {
          HStack {
            DeskLabel(entry.enabled ? "次回" : "停止中の予定")
            Spacer()
            Text(date, format: .dateTime.year().month().day().weekday().hour().minute())
              .environment(\.timeZone, entry.calendar.timeZone)
              .font(display.ui(16, .semibold)).foregroundStyle(display.accent.ink).monospacedDigit()
          }
        }
        HStack {
          DeskLabel("繰り返し")
          Spacer()
          Text(entry.intervalLabel + "　·　" + entry.timeZone).font(display.ui(14, .medium))
        }
        if let reason = entry.pauseReason ?? store.scheduleProblem(entry), entry.nextRunAt != nil {
          DeskNote(reason, warning: true)
        }
        Hairline()
        DeskTitle("依頼内容", size: 17)
        MessageBody(text: entry.prompt)
        HStack {
          Button("予約を編集") { store.editSchedule(entry) }.mantaButtonStyle(.manta(.secondary))
          if entry.nextRunAt != nil {
            Button(entry.enabled ? "一時停止" : "再開") { store.toggleSchedule(entry) }
              .mantaButtonStyle(.manta(.link))
              .disabled(!entry.enabled && store.scheduleProblem(entry) != nil)
          }
        }
        if !hasInspector {
          Hairline()
          ScheduleOwner(entry: entry)
        }
      } else {
        DeskNote("この予約は削除されました。実行履歴は「タスク」からも開けます。")
      }
      Hairline()
      DeskTitle("実行履歴", size: 18)
      if history.isEmpty { DeskNote("まだ実行していません。") }
      VStack(spacing: 0) {
        ForEach(history) { run in
          let name = run.botName ?? store.bots.first { $0.id == run.botID }?.name ?? "以前の担当"
          let label = run.outcome?.rawValue ?? (run.finishedAt == nil ? "実行中" : "終了")
          DeskRow(symbol: "clock.arrow.circlepath",
                  title: run.startedAt.workTimestamp,
                  caption: name + " · " + (run.result ?? run.name), status: label) {
            store.navigate(.request(run.workID))
          }
        }
      }
    }
  }
}

struct ScheduleOwner: View {
  @EnvironmentObject private var store: Store
  let entry: Automation

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      DeskTitle(entry.nextRunAt == nil ? "予約の担当" : "次回の担当", size: 18)
      if let bot = store.bots.first(where: { $0.id == entry.botID }) {
        Button { store.navigate(.profile, botID: bot.id) } label: {
          HStack(spacing: 13) {
            BotIdentity(bot: bot)
            Spacer()
            Image(systemName: "chevron.right").font(.caption)
          }.padding(.vertical, 9)
        }.mantaButtonStyle(DeskRowStyle())
        Hairline()
        DeskLabel("アカウント")
        let choice = entry.choice(for: bot)
        if let account = store.accounts.first(where: { $0.id == choice.accountID }) {
          Text(account.label).fontWeight(.semibold).textSelection(.enabled)
          if !choice.modelDescription.isEmpty { DeskNote(choice.modelDescription) }
          let permissions = DropdownOption.permissions(for: account.provider, current: choice.mode)
          if let option = permissions.first(where: { $0.id == choice.mode }) {
            DeskNote(option.title, warning: option.tone == .caution)
          }
        } else { DeskNote("未設定", warning: true) }
      } else {
        DeskNote("担当なし。実行するには Bot を選んでください。", warning: true)
        Button("担当を選ぶ") { store.editSchedule(entry) }.mantaButtonStyle(.manta(.secondary))
      }
      if let source = entry.source {
        Button("元の会話を読む") {
          store.showMessage(in: source.conversation, id: source.message)
        }.mantaButtonStyle(.manta(.link))
      }
      DeskLabel("プロジェクト")
      Text(entry.project?.path ?? "Bot の会話").textSelection(.enabled).lineSpacing(4)
      Hairline()
      DeskNote("担当の変更は次回から適用します。前の担当の記憶や会話は渡しません。")
    }
  }
}
