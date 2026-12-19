import SwiftUI

struct WorkerPanel: View {
  @EnvironmentObject private var store: Store
  @State private var history = false
  @State private var editing: Job?
  @State private var instruction = ""

  var body: some View {
    let active = store.jobs.filter(\.active)
    let previous = store.jobs.filter { !$0.active }
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 15) {
        if active.isEmpty && previous.isEmpty {
          Label("作業を依頼する", systemImage: "folder.badge.plus").font(.headline)
          Text("入力欄で作業先を選ぶと、プロジェクトごとにワーカーが作業します。")
            .foregroundStyle(Color.mantaMuted).lineSpacing(4)
          Button("プロジェクトを管理…") { store.openSettings(.projects) }.buttonStyle(.manta(.secondary))
        }
        if !active.isEmpty {
          HStack {
            Text("進行中").font(.system(size: 15, weight: .semibold))
            Spacer()
            Text("\(active.count) 件").foregroundStyle(Color.mantaMuted)
          }
          ForEach(active) { job in card(job) }
        }
        if !previous.isEmpty {
          HStack {
            Text("作業履歴").font(.system(size: 15, weight: .semibold))
            Spacer()
            Text("\(previous.count) 件").foregroundStyle(Color.mantaMuted)
          }
          ForEach(previous.prefix(history ? previous.count : 4)) { job in card(job) }
          if previous.count > 4 {
            Button(history ? "最新の4件に戻す" : "作業履歴をすべて表示") { history.toggle() }
              .buttonStyle(.borderless)
          }
        }
      }.padding(17)
    }
    .sheet(item: $editing) { job in
      VStack(alignment: .leading, spacing: 15) {
        Text("追加指示").font(.title2.bold())
        Label(job.project.name, systemImage: "folder")
        Text(job.prompt).lineLimit(3).foregroundStyle(Color.mantaMuted)
        TextField("続けて依頼することを入力", text: $instruction, axis: .vertical)
          .textFieldStyle(.roundedBorder).lineLimit(4...8)
        if store.jobs.contains(where: { $0.id == job.id && $0.active }) {
          Text("現在の作業が完了したら続けて実行します。中断・失敗した場合は実行しません。")
            .font(.callout).foregroundStyle(Color.mantaMuted)
        }
        HStack {
          Spacer()
          Button("キャンセル", role: .cancel) { editing = nil }.keyboardShortcut(.cancelAction)
          Button("指示を送る") {
            store.followUp(job.id, instruction)
            if store.error == nil { editing = nil }
          }.buttonStyle(.manta(.primary))
            .disabled(instruction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .keyboardShortcut(.return, modifiers: .command)
        }
      }.padding(23).frame(width: 420)
    }
  }

  private func card(_ job: Job) -> some View {
    WorkerCard(job: job) {
      instruction = ""
      editing = job
    }
  }
}

private struct WorkerCard: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  let job: Job
  let followUp: () -> Void
  @State private var expanded = false

  private var account: Account? { store.accounts.first { $0.id == job.choice.accountID } }
  private var approval: Approval? { store.approvals.first { $0.jobID == job.id } }
  private var statusColor: Color {
    switch job.status {
    case "承認待ち": .mantaWarning
    case "失敗": .red
    case "中断": .mantaMuted
    default: display.accent.ink
    }
  }
  private var icon: String {
    switch job.status {
    case "承認待ち": "checkmark.shield"
    case "完了": "checkmark.circle"
    case "中断", "失敗": "xmark.circle"
    default: "circle.dotted"
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 11) {
      Button {
        expanded.toggle()
      } label: {
        VStack(alignment: .leading, spacing: 9) {
          HStack {
            Label(job.status, systemImage: icon).font(.system(size: 12, weight: .semibold))
              .foregroundStyle(statusColor)
            Spacer()
            if let start = job.startedAt, job.active {
              Text(start, style: .timer).monospacedDigit().font(.caption).foregroundStyle(
                Color.mantaMuted
              )
              .multilineTextAlignment(.trailing)
            } else if let end = job.finishedAt {
              Text(end, format: .dateTime.month().day().hour().minute()).font(.caption)
                .foregroundStyle(Color.mantaMuted)
            }
            Image(systemName: expanded ? "chevron.down" : "chevron.right")
              .font(.caption).foregroundStyle(Color.mantaMuted)
          }
          Text(job.prompt).font(.system(size: 14, weight: .semibold))
            .lineLimit(expanded ? nil : 2).multilineTextAlignment(.leading)
          Label(job.project.name, systemImage: "folder").lineLimit(1).help(job.project.path)
          Text(account?.label ?? job.choice.accountID)
            .font(.system(size: 12)).foregroundStyle(Color.mantaMuted).lineLimit(1).truncationMode(
              .middle)
        }.contentShape(Rectangle())
      }.buttonStyle(.plain).help(expanded ? "詳細を閉じる" : "作業ログと詳細を表示")
      if let approval {
        Button("確認内容を表示") { store.focusedApprovalID = approval.id }.buttonStyle(.borderless)
      } else if job.active || job.status == "失敗" {
        Hairline()
        let activity = store.turns[job.id]?.activity
        Text(activity ?? job.log.split(separator: "\n").last.map(String.init) ?? job.status)
          .font(.system(size: 13)).lineLimit(3).lineSpacing(3).textSelection(.enabled)
          .foregroundStyle(job.status == "失敗" ? .red : Color.mantaMuted)
      }
      if !job.queued.isEmpty {
        Label("追加指示 \(job.queued.count) 件を待機中", systemImage: "clock").foregroundStyle(
          Color.mantaMuted)
      }
      if expanded {
        Hairline()
        if let path = job.path {
          Text(path).font(.callout).foregroundStyle(Color.mantaMuted).textSelection(.enabled)
          Button("Finder で表示") {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
          }.buttonStyle(.borderless)
        }
        if !job.choice.model.isEmpty { Text("モデル　" + job.choice.model).font(.callout) }
        if !job.choice.mode.isEmpty { Text("権限　" + job.choice.mode).font(.callout) }
        HStack {
          Text("作業ログ").font(.subheadline.bold())
          Spacer()
          CopyButton(value: job.log)
        }
        ScrollView {
          Text(verbatim: job.log.trimmingCharacters(in: .newlines)).font(
            .system(size: 12, design: .monospaced)
          )
          .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
        }.frame(height: 175).defaultScrollAnchor(.bottom)
      }
      if job.active || expanded {
        HStack {
          Button(action: followUp) {
            Label("追加指示", systemImage: "text.bubble").frame(maxWidth: .infinity)
          }.buttonStyle(.manta(.secondary)).disabled(job.session == nil && !job.active)
          if job.active {
            Button("中断", role: .destructive) { store.stopJob(job.id) }.controlSize(.large)
          }
        }
      }
    }
    .padding(15).frame(maxWidth: .infinity, alignment: .leading)
    .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 13))
    .overlay { RoundedRectangle(cornerRadius: 13).strokeBorder(Color.mantaLine) }
  }
}
