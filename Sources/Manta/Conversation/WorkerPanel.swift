import SwiftUI

@MainActor
struct WorkerPanel: View {
  @EnvironmentObject private var store: Store
  @State private var instructionJob: Job?
  @State private var instruction = ""

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 14) {
        HStack {
          Text("ワーカー").font(.headline)
          Spacer()
          Text("\(store.jobs.count) 件").font(.caption).foregroundStyle(.secondary)
        }
        if store.jobs.isEmpty {
          ContentUnavailableView(
            "作業はありません",
            systemImage: "hammer",
            description: Text("会話で依頼した作業がここに表示されます。")
          )
        }
        ForEach(store.jobs.sorted { $0.active && !$1.active }) { job in
          WorkerCard(job: job, account: store.accounts.first { $0.id == job.choice.accountID }) {
            instruction = ""
            instructionJob = job
          } stop: {
            store.stopJob(job.id)
          }
        }
      }
      .padding(17)
    }
    .sheet(item: $instructionJob) { job in
      VStack(alignment: .leading, spacing: 13) {
        Text("ワーカーへの追加指示").font(.headline)
        Text(job.project.name).foregroundStyle(.secondary)
        TextField("追加の指示", text: $instruction, axis: .vertical)
          .textFieldStyle(.roundedBorder)
          .lineLimit(4...8)
        HStack {
          Spacer()
          Button("キャンセル", role: .cancel) { instructionJob = nil }
            .keyboardShortcut(.cancelAction)
          Button("送信") {
            store.followUp(job.id, instruction)
            instructionJob = nil
          }
          .buttonStyle(.borderedProminent)
          .disabled(instruction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          .keyboardShortcut(.defaultAction)
        }
      }
      .padding(18)
      .frame(width: 360)
    }
  }
}

private struct WorkerCard: View {
  var job: Job
  var account: Account?
  var followUp: () -> Void
  var stop: () -> Void
  @State private var expanded = false

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Label(job.status, systemImage: statusIcon)
        .font(.caption.weight(.semibold))
        .foregroundStyle(statusColor)
      Text(job.prompt)
        .font(.callout.weight(.semibold))
        .lineLimit(expanded ? nil : 3)
        .textSelection(.enabled)
      Label(job.project.name, systemImage: "folder")
        .font(.caption)
        .help(job.path ?? job.project.path)
      if let account {
        Text(account.label)
          .font(.caption)
          .foregroundStyle(.secondary)
      }
      DisclosureGroup("作業ログ", isExpanded: $expanded) {
        VStack(alignment: .leading, spacing: 8) {
          if let path = job.path {
            Text(path).font(.caption2).textSelection(.enabled)
              .foregroundStyle(.secondary)
          }
          if job.log.isEmpty {
            Text("ログはまだありません。")
              .foregroundStyle(.secondary)
          } else {
            ScrollView {
              Text(job.log).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxHeight: 220)
          }
        }
        .font(.caption)
        .padding(.top, 6)
      }
      HStack {
        Button("追加指示", action: followUp)
          .tint(.mantaAccent)
          .disabled(job.session == nil && !job.active)
        Spacer()
        if job.active {
          Button("中断", role: .destructive, action: stop)
        }
      }
      .controlSize(.small)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(13)
    .background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
    .overlay {
      RoundedRectangle(cornerRadius: 12)
        .strokeBorder(Color(nsColor: .separatorColor), lineWidth: 0.5)
    }
  }

  private var statusIcon: String {
    switch job.status {
    case "完了": "checkmark.circle"
    case "承認待ち": "exclamationmark.shield"
    case "中断", "失敗": "xmark.circle"
    default: job.active ? "circle.dotted" : "circle"
    }
  }

  private var statusColor: Color {
    switch job.status {
    case "承認待ち": .orange
    case "失敗": .red
    default: job.active || job.status == "完了" ? .mantaAccent : .secondary
    }
  }
}
