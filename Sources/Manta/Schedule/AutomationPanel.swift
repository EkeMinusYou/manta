import SwiftUI

struct AutomationPanel: View {
    @ObservedObject var scheduler: Scheduler
    let botID: String

    @State private var editing: Automation?
    @State private var showingHistory = false

    private var automations: [Automation] {
        scheduler.automations.filter { $0.botID == botID }
    }

    private var runs: [AutomationRun] {
        scheduler.runs.reversed().filter { $0.botID == botID }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("オートメーション").font(.title3.weight(.semibold))
                    Spacer()
                    Button {
                        editing = Automation(botID: botID)
                    } label: {
                        Image(systemName: "plus")
                    }
                    .buttonStyle(.borderless)
                    .help("予約を追加")
                    .accessibilityLabel("予約を追加")
                }
                if let error = scheduler.error {
                    Label(error, systemImage: "exclamationmark.triangle")
                        .font(.callout)
                        .foregroundStyle(.red)
                }
                if automations.isEmpty {
                    Text("予約がありません")
                        .foregroundStyle(.secondary)
                } else {
                    Text("予約").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    ForEach(automations) { entry in
                        card(entry)
                    }
                }
                if !runs.isEmpty {
                    DisclosureGroup("実行履歴", isExpanded: $showingHistory) {
                        VStack(alignment: .leading, spacing: 12) {
                            ForEach(runs) { run in
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(run.name).font(.callout.weight(.semibold))
                                    Text(run.startedAt, format: .dateTime.month().day().hour().minute())
                                        .font(.caption).foregroundStyle(.secondary)
                                    Text(run.result ?? "実行中")
                                        .font(.callout).textSelection(.enabled)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                Divider()
                            }
                        }
                        .padding(.top, 8)
                    }
                }
            }
            .padding(18)
        }
        .sheet(item: $editing) { value in
            AutomationEditor(value: value, scheduler: scheduler)
        }
    }

    private func card(_ value: Automation) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .top) {
                Button(value.name) { editing = value }
                    .buttonStyle(.plain)
                    .font(.callout.weight(.semibold))
                    .help("予約を編集")
                Spacer()
                Toggle("有効", isOn: Binding(get: { value.enabled }, set: {
                    scheduler.setEnabled($0, for: value.id)
                }))
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.mini)
                .disabled(value.nextRunAt == nil)
                .accessibilityLabel("\(value.name)の予約を有効にする")
            }
            if let project = value.project { Label(project.name, systemImage:"folder").font(.caption) }
            if let next = value.nextRunAt {
                Label {
                    Text(next, format: .dateTime.month().day().hour().minute())
                } icon: {
                    Image(systemName: "clock")
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            Label(value.recurrence.title, systemImage: value.recurrence == .once ? "calendar" : "repeat")
                .font(.caption)
                .foregroundStyle(.secondary)
            Text(value.prompt)
                .font(.callout)
                .lineLimit(2)
            if let last = runs.first(where: { $0.automationID == value.id }) {
                Label(last.result ?? "実行中", systemImage: last.result == nil ? "ellipsis.circle" : "clock.arrow.circlepath")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(3)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(.background, in: RoundedRectangle(cornerRadius: 12))
        .overlay {
            RoundedRectangle(cornerRadius: 12).strokeBorder(.quaternary)
        }
        .contextMenu {
            Button("編集…") { editing = value }
            Button("削除", role: .destructive) { scheduler.remove(value.id) }
        }
    }
}

private struct AutomationEditor: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: Store
    @State var value: Automation
    @ObservedObject var scheduler: Scheduler

    private var existing: Bool { scheduler.automations.contains { $0.id == value.id } }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(existing ? "予約を編集" : "予約を追加").font(.title2.weight(.semibold))
            Form {
                TextField("名前", text: $value.name)
                Picker("繰り返し", selection: $value.recurrence) {
                    ForEach(Recurrence.allCases) { recurrence in
                        Text(recurrence.title).tag(recurrence)
                    }
                }
                DatePicker("開始日時", selection: $value.startsAt)
                    .environment(\.timeZone, TimeZone(identifier: value.timeZone) ?? .current)
                LabeledContent("タイムゾーン", value: value.timeZone)
                Picker("実行先", selection: $value.project) {
                    Text("Bot の会話").tag(Project?.none)
                    ForEach(store.projects) { project in
                        Text(project.path).tag(Optional(project))
                    }
                    if let project = value.project, !store.projects.contains(project) {
                        Text("登録解除済み · " + project.name).tag(Optional(project))
                    }
                }
                LabeledContent("依頼内容") {
                    TextEditor(text: $value.prompt)
                        .frame(minHeight: 100)
                        .overlay { RoundedRectangle(cornerRadius: 4).strokeBorder(.quaternary) }
                        .accessibilityLabel("依頼内容")
                }
            }
            Text("プロジェクトを選ぶと実行時の既定ワーカーで作業します。承認が必要な操作は回答を待ちます。")
                .font(.caption)
                .foregroundStyle(.secondary)
            if let error = scheduler.error {
                Text(error).font(.callout).foregroundStyle(.red)
            }
            HStack {
                if existing {
                    Button("削除", role: .destructive) {
                        scheduler.remove(value.id)
                        if scheduler.error == nil { dismiss() }
                    }
                }
                Spacer()
                Button("キャンセル", role: .cancel) { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button("保存") {
                    if scheduler.save(value) { dismiss() }
                }
                .keyboardShortcut(.defaultAction)
                .disabled(value.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                          value.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(22)
        .frame(width: 500)
    }
}
