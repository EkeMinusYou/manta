import SwiftUI

struct AutomationEditor: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @EnvironmentObject private var store: Store
  @State var value: Automation
  @ObservedObject var scheduler: Scheduler
  @State private var deleting = false
  @State private var creatingBot = false
  @FocusState private var editingPrompt: Bool

  private var existing: Automation? { scheduler.automations.first { $0.id == value.id } }
  private var changedTime: Bool {
    existing?.startsAt != value.startsAt || existing?.recurrence != value.recurrence
  }
  private var missingProject: Bool {
    guard let project = value.project else { return false }
    return !store.projects(for: value.botID).contains(project)
  }
  private var problem: String? {
    if !value.assigned, existing == nil { return "仕事を担当する Bot を選んでください。" }
    if value.assigned && missingProject { return "この Bot の担当外です。別のプロジェクトを選ぶか、Bot の設定で追加してください。" }
    if value.assigned, let issue = store.scheduleProblem(value) { return issue }
    if changedTime, let first = value.firstRun,
      (value.calendar.dateInterval(of: .minute, for: first)?.start ?? first) <= Date()
    {
      return "これからの開始日時を指定してください。"
    }
    return nil
  }
  private var valid: Bool {
    !value.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && !value.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && problem == nil
  }
  private var hint: String {
    if !value.assigned {
      return "この予約は停止します。以前の結果と実行中の仕事はそのまま残ります。"
    }
    if let prior = existing, prior.botID != value.botID && prior.nextRunAt != nil {
      return prior.enabled ? "担当の変更は次回から適用します。元の担当の記憶や会話は渡しません。"
        : "保存後も停止中です。予約の詳細で再開できます。"
    }
    if let existing, existing.nextRunAt == nil, !changedTime {
      return "この予約は終了しました。再度実行するには開始日時を変更してください。"
    }
    if existing?.enabled == false && existing?.nextRunAt != nil {
      return "一時停止中です。予約を保存してから一覧で再開できます。"
    }
    if case .cron = value.recurrence {
      return "開始日時以降、条件に合う時刻に実行します。"
    }
    if existing == nil {
      return "Manta を閉じても Runtime が動いていれば実行します。休止中に過ぎた予定は再開時に1回実行します。"
    }
    return value.project == nil
      ? "Bot が会話で回答します。作業の委任には確認が必要です。"
      : "指定したプロジェクトでタスク開始します。\n操作の承認が必要な場合は回答を待ちます。"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(existing == nil ? "予約内容を確認" : "予約を編集")
        .font(display.ui(19, .bold)).frame(height: 58).padding(.horizontal, 26)
      ScrollView {
        VStack(alignment: .leading, spacing: 9) {
          SettingsLine(title: "名前") {
            TextField(
              "予約名", text: $value.name, prompt: Text("例　週次報告").foregroundStyle(Color.mantaMuted)
            )
            .modifier(MantaField()).accessibilityLabel("予約名")
          }
          SettingsLine(title: "担当") {
            ChoiceMenu(label: "次回の担当", selection: $value.botID,
                       options: [.init("", existing == nil ? "担当を選択" : "担当なし・停止")] +
                        store.bots.map { .init($0.id, $0.name, detail: $0.responsibility) })
          }
          if let bot = store.bots.first(where: { $0.id == value.botID }) {
            let id = value.choice(for: bot).accountID
            SettingsLine(title: "使用アカウント") {
              Text(store.accounts.first { $0.id == id }?.label ?? "未設定")
                .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
                .lineLimit(1).truncationMode(.middle)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
          } else if store.bots.isEmpty {
            Button("担当する Bot を作成…") { creatingBot = true }.mantaButtonStyle(.manta(.link))
          }
          SettingsLine(title: "繰り返し") {
            if case .cron = value.recurrence {
              Text(value.recurrence.title).font(display.ui(14, .semibold))
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
              ChoiceMenu(
                label: "繰り返し", selection: $value.recurrence,
                options: Recurrence.presets.map { .init($0, $0.title) })
            }
          }
          SettingsLine(title: "開始日時") {
            ScheduleDateMenu(date: $value.startsAt, calendar: value.calendar, zone: value.timeZone)
          }
          if let date = changedTime ? value.firstRun : existing?.nextRunAt,
            value.recurrence != .once
          {
            SettingsLine(title: changedTime ? "初回" : "次回") {
              Text(date, format: .dateTime.year().month().day().weekday().hour().minute())
                .environment(\.timeZone, value.calendar.timeZone)
                .frame(maxWidth: .infinity, alignment: .leading)
            }.font(display.ui(13)).foregroundStyle(Color.mantaMuted)
          }
          project
          VStack(alignment: .leading, spacing: 8) {
            Text("依頼内容").font(display.ui(14, .bold))
            TextEditor(text: $value.prompt)
              .font(display.ui(14)).lineSpacing(4).scrollContentBackground(.hidden)
              .focused($editingPrompt)
              .frame(height: 54).padding(.vertical, 9).fieldBorder(focused: editingPrompt)
              .accessibilityLabel("依頼内容")
          }
        }.padding(.horizontal, 26).padding(.bottom, 3)
      }
      Group {
        if let message = scheduler.error ?? problem {
          Label(message, systemImage: "exclamationmark.triangle").foregroundStyle(Color.mantaWarning)
        } else {
          Text(hint).foregroundStyle(Color.mantaMuted)
        }
      }.font(display.ui(12)).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 26).padding(.vertical, 9)
      Hairline().padding(.horizontal, 26)
      footer
    }.frame(width: 560, height: 552).background(Color.mantaSurface)
      .mantaSheet(isPresented: $creatingBot) {
        NewBotView { bot in
          value.botID = bot.id
          creatingBot = false
        }.presentationSizing(.fitted)
      }
      .mantaDialog(isPresented: $deleting) {
        MantaDialog(title: "予約を削除しますか？", icon: "calendar", subject: value.name,
          message: "今後の予約を削除します。実行履歴と実行中の作業は残ります。",
          confirm: .init("削除", destructive: true) {
            scheduler.remove(value.id)
            if scheduler.error == nil { dismiss() }
          })
      }
  }

  private var project: some View {
    VStack(alignment: .leading, spacing: 6) {
      SettingsLine(title: "プロジェクト") {
        ChoiceMenu(
          label: "プロジェクト", selection: $value.project,
          options: DropdownOption.destinations(store.projects(for: value.botID), current: value.project))
          .disabled(!value.assigned)
      }
      if let project = value.project {
        Text(project.path).font(display.ui(12))
          .foregroundStyle(missingProject ? Color.mantaWarning : .mantaMuted)
          .lineLimit(1).truncationMode(.middle).textSelection(.enabled).help(project.path)
          .frame(width: 325, alignment: .leading).frame(maxWidth: .infinity, alignment: .trailing)
      }
    }
  }

  private var footer: some View {
    HStack(spacing: 12) {
      if existing != nil {
        Button("削除…", role: .destructive) { deleting = true }
          .mantaButtonStyle(.plain).foregroundStyle(.red)
      }
      Spacer()
      Button("キャンセル", role: .cancel) { dismiss() }.mantaButtonStyle(.manta(.plain))
        .keyboardShortcut(.cancelAction)
      Button(existing == nil ? "予約する" : "保存") {
        var updated = value
        if changedTime && existing?.nextRunAt == nil { updated.enabled = true }
        if !value.assigned { updated.unassign() }
        if store.saveSchedule(updated) { dismiss() }
      }.mantaButtonStyle(.manta(.primary, width: 86)).keyboardShortcut("s").disabled(!valid)
    }.frame(height: 64).padding(.horizontal, 26)
  }
}

extension DropdownOption where Value == Project? {
  static func destinations(_ projects: [Project], current: Project?) -> [Self] {
    var options = [Self(nil, "Bot の会話", symbol: "bubble.left.and.bubble.right")]
    options += projects.map { Self($0, $0.name, symbol: "folder", detail: $0.path) }
    if let current, !projects.contains(current) {
      options.append(Self(
        current, "担当外 · " + current.name, symbol: "folder.badge.questionmark",
        detail: current.path, tone: .caution, enabled: false))
    }
    return options
  }
}
