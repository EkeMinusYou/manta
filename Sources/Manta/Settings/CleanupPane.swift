import SwiftUI

struct CleanupPane: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @State private var confirmation: Confirmation?
  @State private var selected: Set<Job.ID> = []
  @State private var checkedDays: Int?

  private enum Confirmation: Identifiable {
    case enable, clean(Set<Job.ID>)
    var id: String {
      switch self {
      case .enable: "enable"
      case .clean: "clean"
      }
    }
  }

  private var policy: WorktreeCleanupPolicy { store.worktreeCleanupPolicy }
  private var scanning: Bool { store.worktreeCleanupActivity != nil }
  private var candidates: Set<Job.ID> {
    Set(store.worktreeCleanupRows.filter { $0.outcome == .eligible }.map(\.id))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Toggle("worktree を自動で整理", isOn: Binding(
        get: { policy.enabled },
        set: { enabled in
          if enabled { confirmation = .enable } else { setEnabled(false) }
        }
      ))
      .toggleStyle(MantaSwitch()).font(display.ui(17, .bold))
      .disabled(!policy.enabled && (scanning || checkedDays != policy.retentionDays))
      Text("起動時と、その後は1時間ごとに、期間を過ぎた作業領域を確認します。")
        .foregroundStyle(Color.mantaMuted).padding(.top, 12)
      HStack {
        Text("完了後に残す期間")
        Spacer()
        NumberField(
          label: "完了後に残す期間",
          value: Binding(
            get: { policy.retentionDays },
            set: { days in
              var updated = policy
              updated.retentionDays = days
              store.setWorktreeCleanupPolicy(updated)
            }),
          range: WorktreeCleanupPolicy.retentionRange, unit: "日"
        ).frame(width: 161)
      }.padding(.top, 24).disabled(scanning)
      Hairline().padding(.vertical, 24)
      HStack {
        Text("整理の対象").font(display.ui(17, .bold))
        Spacer()
        if scanning {
          ProgressView().controlSize(.small)
          Text(store.worktreeCleanupActivity == .preview ? "確認中…" : "整理中…")
            .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
        } else {
          Button { Task { await refresh() } } label: {
            Label("もう一度確認", systemImage: "arrow.clockwise")
          }.mantaButtonStyle(.manta(.link))
        }
      }
      Text("変更がなく、独自のコミットもない worktree だけを削除します。会話と作業履歴は残ります。")
        .foregroundStyle(Color.mantaMuted).lineSpacing(4).padding(.top, 16)
        .fixedSize(horizontal: false, vertical: true)
      if !store.worktreeCleanupRows.isEmpty {
        LazyVStack(spacing: 0) {
          ForEach(store.worktreeCleanupRows) { row in
            item(row)
            Hairline()
          }
        }.padding(.top, 18)
        HStack {
          Text("削除候補 \(candidates.count) 件　保持 \(kept) 件")
            .font(display.ui(14)).foregroundStyle(Color.mantaMuted)
          Spacer()
          Button(candidates.isEmpty ? "今すぐ整理…" : "\(candidates.count) 件を整理…") {
            confirmation = .clean(candidates)
          }
          .mantaButtonStyle(.manta(.primary, width: 142))
          .disabled(candidates.isEmpty || scanning || checkedDays != policy.retentionDays)
        }.padding(.top, 24)
      } else if !scanning {
        Text("整理する作業領域はありません。")
          .foregroundStyle(Color.mantaMuted).padding(.top, 32)
      }
      if let run = store.worktreeCleanupLastRun {
        Text("前回の整理　\(run.finishedAt.formatted(date: .abbreviated, time: .shortened))　\(run.removedCount) 件を削除")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted).padding(.top, 20)
      }
    }
    .task(id: policy.retentionDays) {
      guard store.showsSettings else { return }
      if checkedDays != nil { try? await Task.sleep(for: .milliseconds(250)) }
      if !Task.isCancelled { await refresh() }
    }
    .onChange(of: store.worktreeCleanupActivity) { previous, current in
      if previous != nil && current == nil { checkedDays = policy.retentionDays }
    }
    .alert(item: $confirmation) { choice in
      switch choice {
      case .enable:
        return Alert(
          title: Text("自動整理を有効にしますか？"),
          message: Text("完了から \(policy.retentionDays) 日を過ぎた、すべての Bot の作業領域が対象です。まもなく初回の整理が始まります。変更のない worktree と削除可能な専用ブランチを削除します。"),
          primaryButton: .default(Text("有効にする")) { setEnabled(true) },
          secondaryButton: .cancel(Text("キャンセル")))
      case .clean(let ids):
        return Alert(
          title: Text("\(ids.count) 件の作業領域を整理しますか？"),
          message: Text("候補の状態を確認し直し、変更のない worktree と削除可能な専用ブランチを削除します。追加指示は新しい作業領域で始まります。"),
          primaryButton: .destructive(Text("整理する")) {
            Task { await store.cleanWorktrees(confirmedIDs: ids) }
          },
          secondaryButton: .cancel(Text("キャンセル")))
      }
    }
  }

  private var kept: Int {
    store.worktreeCleanupRows.filter {
      if case .kept = $0.outcome { true } else { false }
    }.count
  }

  private func setEnabled(_ enabled: Bool) {
    var updated = policy
    updated.enabled = enabled
    store.setWorktreeCleanupPolicy(updated)
  }

  private func refresh() async {
    guard !scanning else { return }
    let days = policy.retentionDays
    await store.previewWorktreeCleanup()
    if !Task.isCancelled { checkedDays = days }
  }

  private func item(_ row: WorktreeCleanupRow) -> some View {
    let job = row.job
    let name = store.bots.first { $0.id == job.botID }?.name ?? job.botID
    let expanded = selected.contains(job.id)
    return VStack(alignment: .leading, spacing: 8) {
      Button {
        if expanded { selected.remove(job.id) } else { selected.insert(job.id) }
      } label: {
        HStack(spacing: 14) {
          Image(systemName: "arrow.triangle.branch").foregroundStyle(Color.mantaMuted)
          VStack(alignment: .leading, spacing: 6) {
            Text(job.project.name).font(display.ui(15, .semibold)).truncationMode(.middle)
            Text(name + " · " + job.prompt).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
          }.lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
          switch row.outcome {
          case .eligible: Text("削除候補").foregroundStyle(display.accent.ink)
          case .kept(let reason):
            Text(reason).foregroundStyle(Color.mantaMuted).multilineTextAlignment(.trailing)
              .frame(maxWidth: 270, alignment: .trailing)
          case .removed: Text("整理済み").foregroundStyle(Color.mantaMuted)
          case .notWorktree: EmptyView()
          }
          Image(systemName: expanded ? "chevron.up" : "chevron.down")
            .font(.caption).foregroundStyle(Color.mantaMuted)
        }.padding(.vertical, 12).frame(minHeight: 71).contentShape(Rectangle())
      }.mantaButtonStyle(.plain)
      if expanded {
        VStack(alignment: .leading, spacing: 6) {
          if let date = job.finishedAt {
            Text("終了　\(date.formatted(date: .abbreviated, time: .shortened))")
          }
          Text(job.prompt)
          if let path = job.path { Text(path) }
        }
        .textSelection(.enabled).foregroundStyle(Color.mantaMuted)
        .font(display.ui(13)).padding(.leading, 30).padding(.bottom, 14)
      }
    }
  }
}
