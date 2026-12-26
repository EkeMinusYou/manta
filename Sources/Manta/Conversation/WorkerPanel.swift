import SwiftUI

extension Job {
  func statusColor(_ accent: DisplayPreferences.Accent) -> Color {
    switch status {
    case "承認待ち": .mantaWarning
    case "失敗": .red
    case "中断": .mantaMuted
    default: accent.ink
    }
  }

  var icon: String {
    switch status {
    case "承認待ち": "checkmark.shield"
    case "完了": "checkmark.circle"
    case "中断", "失敗": "xmark.circle"
    default: "circle.dashed"
    }
  }
}

struct WorkerPanel: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @Binding var focusedJobID: String?
  @State private var history = false
  @State private var editing: Job?

  var body: some View {
    let active = store.jobs.filter(\.active)
    let previous = store.jobs.filter { !$0.active }
    let showsHistory = history || previous.dropFirst().contains { $0.id == focusedJobID }
    ScrollViewReader { proxy in
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 16) {
          if active.isEmpty && previous.isEmpty {
            let empty = store.projects(for: store.selected).isEmpty
            Text(empty ? "作業先を設定" : "ワーカーに依頼する").font(display.ui(16, .bold))
            Text(empty ? "この Bot に任せるフォルダを選んでください。" : "フォルダごとにワーカーが作業し、この会話に結果を届けます。")
              .foregroundStyle(Color.mantaMuted).lineSpacing(4)
            Button(empty ? "Bot の作業先を設定" : "新しい依頼") {
              if empty { store.openSettings(tab: .projects) } else { store.sheet = .work }
            }.mantaButtonStyle(.manta(.secondary))
          }
          if !active.isEmpty {
            heading("進行中", count: active.count)
            ForEach(active) { job in card(job) }
          } else if !previous.isEmpty {
            heading("作業履歴", count: previous.count)
          }
          if !previous.isEmpty {
            if active.isEmpty || showsHistory {
              ForEach(previous) { job in card(job) }
            } else if let latest = previous.first {
              card(latest)
            }
            if !active.isEmpty && previous.count > 1 {
              Button {
                if showsHistory { focusedJobID = nil }
                history = !showsHistory
              } label: {
                Label(showsHistory ? "作業履歴を閉じる" : "作業履歴を開く", systemImage: "clock.arrow.circlepath")
              }.mantaButtonStyle(.manta(.link))
            }
          }
        }.padding(.horizontal, 17).padding(.vertical, 22)
      }
      .task(id: focusedJobID) {
        guard let id = focusedJobID else { return }
        await Task.yield()
        if focusedJobID == id { proxy.scrollTo(id) }
      }
    }
    .mantaSheet(item: $editing) { job in
      WorkerInstruction(job: job)
    }
  }

  private func heading(_ title: String, count: Int) -> some View {
    HStack {
      Text(title).font(display.ui(16, .bold))
      Spacer()
      Text("\(count) 件").font(display.ui(12)).foregroundStyle(Color.mantaMuted)
    }.frame(height: 34).padding(.horizontal, 4)
  }

  private func card(_ job: Job) -> some View {
    WorkerCard(job: job, expanded: focusedJobID == job.id) {
      focusedJobID = focusedJobID == job.id ? nil : job.id
    } followUp: {
      editing = job
    }.id(job.id)
  }
}

struct WorkerInstruction: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @EnvironmentObject private var store: Store
  let job: Job
  @State var instruction = ""
  @FocusState private var focused: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("追加指示").font(display.ui(19, .bold))
      Label(job.project.name, systemImage: "folder")
        .lineLimit(1).truncationMode(.middle).help(job.project.path)
      Text(job.prompt).lineLimit(3).foregroundStyle(Color.mantaMuted)
      TextField("続けて依頼することを入力", text: $instruction, axis: .vertical)
        .textFieldStyle(.plain).lineLimit(4...8).focused($focused)
        .padding(.vertical, 11).fieldBorder(focused: focused)
      if store.jobs.contains(where: { $0.id == job.id && $0.active }) {
        Text("現在の作業が完了したら続けて実行します。中断・失敗した場合は実行しません。")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted).lineSpacing(4)
      } else if store.jobs.first(where: { $0.id == job.id })?.cleanedAt != nil {
        Text("作業領域は整理済みです。前回の依頼とログを引き継ぎ、新しい worktree で作業します。")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted).lineSpacing(4)
      }
      Hairline()
      HStack {
        Spacer()
        Button("キャンセル", role: .cancel) { dismiss() }
          .mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        Button("指示を送る") {
          store.followUp(job.id, instruction)
          if store.error == nil { dismiss() }
        }.mantaButtonStyle(.manta(.primary))
          .disabled(instruction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          .keyboardShortcut(.return, modifiers: .command)
      }
    }.padding(26).frame(width: 465).background(Color.mantaSurface)
      .onAppear { focused = true }
      .interactiveDismissDisabled(!instruction.isEmpty)
  }
}

private struct WorkerCard: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  let job: Job
  let expanded: Bool
  let toggle: () -> Void
  let followUp: () -> Void

  private var account: String {
    store.accounts.first { $0.id == job.choice.accountID }?.label ?? job.choice.accountID
  }
  private var approval: Approval? { store.approvals.first { $0.jobID == job.id } }

  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      Button(action: toggle) {
        VStack(alignment: .leading, spacing: 15) {
          HStack {
            Label(job.status, systemImage: job.icon).font(display.ui(12, .bold))
              .foregroundStyle(job.statusColor(display.accent))
            Spacer()
            if let start = job.startedAt, job.active {
              Text(start, style: .timer).monospacedDigit().font(display.ui(12))
                .foregroundStyle(Color.mantaMuted).multilineTextAlignment(.trailing)
            } else if let end = job.finishedAt {
              Text(end, format: .dateTime.month().day().hour().minute()).font(display.ui(12))
                .foregroundStyle(Color.mantaMuted)
            }
            Image(systemName: expanded ? "chevron.down" : "chevron.right")
              .font(.caption).foregroundStyle(Color.mantaMuted)
          }.frame(minHeight: 20)
          Text(job.prompt).font(display.ui(16, .bold))
            .lineLimit(expanded ? nil : 2).multilineTextAlignment(.leading).lineSpacing(4)
            .fixedSize(horizontal: false, vertical: true)
          if job.active || expanded {
            VStack(alignment: .leading, spacing: 11) {
              Label(job.project.name, systemImage: "folder").lineLimit(1).help(job.project.path)
              Text(account).lineLimit(1).truncationMode(.middle).help(account)
            }.font(display.ui(13)).foregroundStyle(Color.mantaMuted)
          } else {
            Text(job.project.name + "  ·  " + account)
              .lineLimit(1).truncationMode(.middle).font(display.ui(13)).foregroundStyle(
                Color.mantaMuted
              )
              .help(job.project.path + "\n" + account)
          }
        }.frame(maxWidth: .infinity, minHeight: 94, alignment: .leading).contentShape(Rectangle())
      }.mantaButtonStyle(.plain).help(expanded ? "詳細を閉じる" : "作業ログと詳細を表示")
      if let approval {
        Button("確認内容を表示") { store.focusedApprovalID = approval.id }
          .mantaButtonStyle(.manta(.link))
      } else if job.active || job.status == "失敗" {
        VStack(alignment: .leading, spacing: 8) {
          Hairline()
          progress
        }.padding(.top, 4)
      }
      ChildProgress(rows: store.turns[job.id]?.children ?? job.children ?? [])
      if !job.queued.isEmpty {
        Label("追加指示 \(job.queued.count) 件を待機中", systemImage: "clock")
          .foregroundStyle(Color.mantaMuted)
      }
      if expanded { details }
      if job.active || expanded {
        HStack(spacing: 9) {
          Button(action: followUp) {
            Label("追加指示", systemImage: "text.bubble").frame(maxWidth: .infinity)
          }.mantaButtonStyle(.manta(.secondary))
            .disabled(job.cleanupStartedAt != nil || (job.session == nil && !job.active && job.cleanedAt == nil))
          if job.active {
            Button("中断", role: .destructive) { store.stopJob(job.id) }
              .mantaButtonStyle(.manta(.outline, width: 80))
          }
        }.padding(.top, job.active ? 16 : 0)
      }
    }
    .padding(16).frame(maxWidth: .infinity, alignment: .leading)
    .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 13))
    .overlay { RoundedRectangle(cornerRadius: 13).strokeBorder(Color.mantaLine) }
  }

  @ViewBuilder
  private var progress: some View {
    let turn = store.turns[job.id]
    if let steps = turn?.steps, !steps.isEmpty {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
          HStack(spacing: 12) {
            VStack(spacing: 3) {
              Color.mantaLine.frame(width: 1).opacity(index == 0 ? 0 : 1)
              stepIcon(step.state).frame(width: 16, height: 16)
              Color.mantaLine.frame(width: 1).opacity(index == steps.count - 1 ? 0 : 1)
            }.frame(height: 40)
            Text(step.title).lineLimit(2).lineSpacing(3).font(display.ui(14))
              .foregroundStyle(index == steps.count - 1 ? Color.mantaInk : .mantaMuted)
              .help(step.title)
          }.frame(minHeight: 40)
        }
      }
    } else {
      Text(turn?.activity ?? job.log.split(separator: "\n").last.map(String.init) ?? job.status)
        .font(display.ui(13)).lineLimit(3).lineSpacing(3).textSelection(.enabled)
        .foregroundStyle(job.status == "失敗" ? .red : Color.mantaMuted)
    }
  }

  @ViewBuilder
  private func stepIcon(_ state: ToolStep.State) -> some View {
    switch state {
    case .completed:
      Image(systemName: "checkmark.circle").foregroundStyle(display.accent.ink).accessibilityLabel(
        "完了")
    case .failed:
      Image(systemName: "xmark.circle").foregroundStyle(Color.mantaWarning).accessibilityLabel("失敗")
    case .started:
      Image(systemName: "circle.dashed").foregroundStyle(display.accent.ink).accessibilityLabel(
        "開始")
    case .activity:
      Image(systemName: "circle").foregroundStyle(Color.mantaMuted).accessibilityLabel("操作")
    }
  }

  @ViewBuilder
  private var details: some View {
    Hairline()
    if let date = job.cleanedAt {
      Label("作業領域を整理済み　\(date.formatted(date: .abbreviated, time: .omitted))", systemImage: "checkmark")
        .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
    } else if let path = job.path {
      Text(path).font(display.ui(13)).foregroundStyle(Color.mantaMuted).textSelection(.enabled)
      Button("Finder で表示") {
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
      }.mantaButtonStyle(.manta(.link))
    }
    if !job.choice.model.isEmpty { Text("モデル　" + job.choice.model).font(display.ui(13)) }
    if !job.choice.mode.isEmpty { Text("権限　" + job.choice.mode).font(display.ui(13)) }
    HStack {
      Text("作業ログ").font(display.ui(14, .bold))
      Spacer()
      CopyButton(value: job.log)
    }
    let log = Text(verbatim: job.log.trimmingCharacters(in: .newlines))
      .font(display.monospace).lineSpacing(3)
      .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
    ViewThatFits(in: .vertical) {
      log.fixedSize(horizontal: false, vertical: true)
      ScrollView { log }.defaultScrollAnchor(.bottom, for: .initialOffset)
    }
    .frame(maxHeight: 175)
    .padding(10).background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 8))
  }
}
