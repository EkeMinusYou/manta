import SwiftUI

struct AutomationPanel: View {
  @Environment(\.display) private var display
  @ObservedObject var scheduler: Scheduler
  let botID: String
  @State private var editing: Automation?
  @State private var showingHistory = false
  @State private var expanded: String?

  private var entries: [Automation] {
    scheduler.automations.filter { $0.botID == botID }.sorted {
      if $0.enabled != $1.enabled { return $0.enabled }
      return ($0.nextRunAt ?? .distantFuture) < ($1.nextRunAt ?? .distantFuture)
    }
  }
  private var runs: [AutomationRun] {
    scheduler.runs.reversed().filter { $0.botID == botID }
  }

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 16) {
        HStack {
          Text("予約").font(.system(size: 15, weight: .semibold))
          Spacer()
          Button {
            editing = Automation(botID: botID)
          } label: {
            Label("予約を追加", systemImage: "plus")
          }.buttonStyle(.borderless)
        }
        if let error = scheduler.error {
          Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
        }
        if entries.isEmpty {
          Text("明日のリリース確認や、毎週の進捗報告を予約できます。")
            .lineSpacing(4).foregroundStyle(Color.mantaMuted)
        }
        ForEach(entries) { entry in card(entry) }
        Text("Manta の起動中に実行します。終了中に逃した予定は次の起動時に1回実行します。")
          .font(.callout).foregroundStyle(Color.mantaMuted).lineSpacing(3)
        if !runs.isEmpty {
          Hairline()
          Button {
            showingHistory.toggle()
          } label: {
            HStack {
              Label("実行履歴", systemImage: "clock.arrow.circlepath")
              Spacer()
              Text("\(runs.count) 件")
              Image(systemName: showingHistory ? "chevron.up" : "chevron.down").font(.caption)
            }.contentShape(Rectangle())
          }.buttonStyle(.borderless)
          if showingHistory {
            ForEach(runs) { run in
              VStack(alignment: .leading, spacing: 7) {
                Button {
                  expanded = expanded == run.id ? nil : run.id
                } label: {
                  HStack {
                    Text(run.name).font(.headline)
                    Spacer()
                    Image(systemName: expanded == run.id ? "chevron.up" : "chevron.down")
                  }.contentShape(Rectangle())
                }.buttonStyle(.plain)
                Text(run.startedAt, format: .dateTime.year().month().day().hour().minute())
                  .font(.callout).foregroundStyle(Color.mantaMuted)
                if expanded == run.id {
                  MessageBody(text: run.result ?? "実行中")
                } else {
                  Text(run.result ?? "実行中").lineLimit(2).foregroundStyle(Color.mantaMuted)
                }
              }
              Hairline()
            }
          }
        }
      }.padding(18)
    }
    .sheet(item: $editing) { value in
      AutomationEditor(value: value, scheduler: scheduler)
    }
  }

  private func card(_ value: Automation) -> some View {
    let last = runs.first { $0.automationID == value.id }
    return VStack(alignment: .leading, spacing: 10) {
      HStack {
        Text(value.name).font(.system(size: 15, weight: .semibold)).lineLimit(2)
        Spacer()
        if value.nextRunAt != nil {
          Toggle(
            "有効",
            isOn: Binding(
              get: { value.enabled },
              set: {
                scheduler.setEnabled($0, for: value.id)
              })
          )
          .labelsHidden().toggleStyle(.switch).controlSize(.small)
          .accessibilityLabel(value.name + "の予約を有効にする")
        }
      }
      if let next = value.nextRunAt, value.enabled {
        HStack(spacing: 5) {
          Image(systemName: "clock")
          Text("次回")
          Text(next, format: .dateTime.month().day().weekday().hour().minute()).monospacedDigit()
        }.font(.system(size: 13, weight: .medium)).foregroundStyle(display.accent.ink)
      } else if value.nextRunAt != nil {
        Label("一時停止中", systemImage: "pause.circle").foregroundStyle(Color.mantaMuted)
      } else if last?.finishedAt != nil {
        Label("終了", systemImage: "clock.arrow.circlepath").foregroundStyle(Color.mantaMuted)
      }
      HStack(spacing: 9) {
        Text(value.recurrence.title)
        Label(
          value.project?.name ?? "Bot の会話",
          systemImage: value.project == nil ? "bubble.left" : "folder"
        )
        .lineLimit(1).truncationMode(.middle).help(value.project?.path ?? "")
      }.font(.callout).foregroundStyle(Color.mantaMuted)
      if let last {
        Text(last.result ?? "実行中").font(.callout).lineLimit(2).textSelection(.enabled)
      }
      Button {
        editing = value
      } label: {
        Label("内容を確認・編集", systemImage: "pencil")
      }.buttonStyle(.borderless).accessibilityLabel(value.name + "の予約を編集")
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(15).background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 12))
    .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Color.mantaLine) }
  }
}

struct AutomationEditor: View {
  @Environment(\.dismiss) private var dismiss
  @EnvironmentObject private var store: Store
  @State var value: Automation
  @ObservedObject var scheduler: Scheduler
  @State private var deleting = false

  private var existing: Automation? { scheduler.automations.first { $0.id == value.id } }
  private var changedTime: Bool {
    existing?.startsAt != value.startsAt || existing?.recurrence != value.recurrence
  }
  private var problem: String? {
    if let project = value.project, !store.projects.contains(project) {
      return "登録が解除されています。別の作業先を選んでください。"
    }
    if changedTime, let first = value.firstRun,
      (Calendar.current.dateInterval(of: .minute, for: first)?.start ?? first) <= Date()
    {
      return "これからの開始日時を指定してください。"
    }
    return nil
  }
  private var valid: Bool {
    !value.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && !value.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && problem == nil
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text(existing == nil ? "予約を追加" : "予約を編集").font(.title2.bold())
      LabeledContent("名前") {
        TextField("例　週次報告", text: $value.name).textFieldStyle(.roundedBorder)
          .frame(width: 350).accessibilityLabel("予約名")
      }
      HStack {
        Picker("繰り返し", selection: $value.recurrence) {
          ForEach(Recurrence.allCases) { recurrence in Text(recurrence.title).tag(recurrence) }
        }.fixedSize()
        Spacer()
        DatePicker("開始", selection: $value.startsAt)
          .environment(\.timeZone, TimeZone(identifier: value.timeZone) ?? .current).fixedSize()
      }
      HStack {
        Text(value.timeZone)
        Spacer()
        if value.recurrence == .weekdays, value.firstRun != value.startsAt,
          let first = value.firstRun
        {
          Text("初回")
          Text(first, format: .dateTime.month().day().weekday().hour().minute())
        }
      }.font(.callout).foregroundStyle(Color.mantaMuted)
      Picker("実行先", selection: $value.project) {
        Text("Bot の会話").tag(Project?.none)
        ForEach(store.projects) { project in Text(project.name).tag(Optional(project)) }
        if let project = value.project, !store.projects.contains(project) {
          Text("登録解除済み · " + project.name).tag(Optional(project))
        }
      }
      if let project = value.project {
        Text(project.path).font(.callout).foregroundStyle(Color.mantaMuted)
          .lineLimit(2).truncationMode(.middle).textSelection(.enabled)
      }
      VStack(alignment: .leading, spacing: 7) {
        Text("依頼内容").font(.headline)
        TextEditor(text: $value.prompt).font(.body).padding(7)
          .frame(height: 108).background(Color.mantaSurface)
          .overlay { RoundedRectangle(cornerRadius: 7).strokeBorder(Color.mantaLine) }
          .accessibilityLabel("依頼内容")
      }
      if let message = problem ?? scheduler.error {
        Label(message, systemImage: "exclamationmark.triangle").foregroundStyle(Color.mantaWarning)
      } else {
        Text(
          value.project == nil
            ? "Bot が会話で回答します。作業の委任には確認が必要です。" : "指定した作業先でワーカーを開始します。操作の承認が必要な場合は回答を待ちます。"
        )
        .foregroundStyle(Color.mantaMuted).font(.callout)
      }
      Hairline()
      HStack {
        if existing != nil {
          Button("削除…", role: .destructive) { deleting = true }
        }
        Spacer()
        Button("キャンセル", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction)
        Button(existing == nil ? "予約する" : "保存") {
          var updated = value
          if changedTime && existing?.nextRunAt == nil { updated.enabled = true }
          if scheduler.save(updated) { dismiss() }
        }.buttonStyle(.manta(.primary)).keyboardShortcut("s").disabled(!valid)
      }
    }.padding(24).frame(width: 535).background(Color.mantaSurface)
      .alert("「\(value.name)」を削除しますか？", isPresented: $deleting) {
        Button("削除", role: .destructive) {
          scheduler.remove(value.id)
          if scheduler.error == nil { dismiss() }
        }
        Button("キャンセル", role: .cancel) {}
      } message: {
        Text("今後の予約を削除します。実行履歴と実行中の作業は残ります。")
      }
  }
}
