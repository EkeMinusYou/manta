import SwiftUI

struct TaskProposalEditor: View {
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @Environment(\.display) private var display
  let first: Approval
  @State private var edits: [UUID: String] = [:]
  @State private var continuous = false
  @State private var workers: [UUID: Choice] = [:]

  private var proposals: [Approval] {
    store.pending.filter {
      $0.id == first.id || (first.workID != nil && $0.workID == first.workID &&
        $0.botID == first.botID && $0.proposal != nil && first.proposal?.delegationID == nil &&
        $0.proposal?.delegationID == nil)
    }
  }

  var body: some View {
    let rows = proposals
    let canContinue = first.scheduled == nil && first.proposal?.delegationID == nil
      && first.workID.flatMap { store.workItem($0) }?.goal == nil
    VStack(alignment: .leading, spacing: 16) {
      Text("タスクの開始前に確認").font(display.ui(18, .bold))
      if canContinue {
        Segments(label: "実行方法", selection: $continuous, items: [(false, "通常"), (true, "達成まで継続")])
      }
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          ForEach(rows) { row in
            if let job = row.proposal {
              Text(job.project.isTaskFolder ? "プロジェクトなし" : job.project.path)
                .font(display.ui(14, .semibold)).textSelection(.enabled)
              let selected = workers[row.id] ?? job.choice
              if row.scheduled == nil, let bot = store.library.conversation(job.botID) {
                HStack {
                  Text("ワーカー").font(display.ui(13)).foregroundStyle(Color.mantaMuted)
                  AgentPicker(bot: bot, role: .task, current: selected, original: job.choice) { workers[row.id] = $0 }
                  if !selected.mode.isEmpty { DeskNote(selected.mode) }
                }
              } else {
                DeskNote([selected.accountID, selected.modelDescription, selected.mode].filter { !$0.isEmpty }.joined(separator: " · "))
              }
              if selected == job.choice, let decision = job.workerDecision {
                DeskNote("選定理由　" + decision.reason + "\n次回の基準　" + decision.rule)
              }
              TextField("渡す内容", text: Binding(get: { edits[row.id] ?? job.prompt },
                set: { edits[row.id] = $0 }), axis: .vertical)
                .lineLimit(2...5).textFieldStyle(.plain).fieldBorder()
              Hairline()
            }
          }
        }
      }.frame(height: rows.count > 1 ? 310 : 190)
      DeskNote("Git は個別の worktree、通常のフォルダは直接編集します。")
      HStack {
        Spacer()
        Button("戻る") { dismiss() }.mantaButtonStyle(.manta(.plain))
        Button("タスク開始") {
          if store.attempt({ try store.confirmProposals(rows, edits: edits, continuous: continuous && canContinue, workers: workers) }) {
            dismiss()
          }
        }.mantaButtonStyle(.manta(.primary))
          .disabled(!rows.contains { $0.id == first.id })
      }
    }.padding(24).frame(width: 520).background(Color.mantaSurface)
  }
}

extension Store {
  func confirmProposals(_ rows: [Approval], edits: [UUID: String], continuous: Bool,
                        workers: [UUID: Choice] = [:]) throws {
    if runtime != nil, !workers.isEmpty {
      try invoke(.confirmWorkers(rows.map(\.id), edits, continuous, workers))
      return
    }
    if runtime != nil { try invoke(.confirmProposals(rows.map(\.id), edits, continuous)); return }
    guard let first = rows.first, let bot = library.conversation(first.botID) else {
      throw MantaError("担当を確認してください。")
    }
    let jobs = try rows.map { row -> Job in
      guard row.workID == first.workID, row.botID == first.botID,
            let item = pending.first(where: { $0.id == row.id }), var job = item.proposal,
            job.botID == bot.id, canAssign(job.project, to: bot.id) else {
        throw MantaError("担当またはプロジェクトが変わりました。")
      }
      if let choice = workers[row.id] {
        guard item.scheduled == nil else { throw MantaError("予約の実行先は変更できません。") }
        try checkSelection(choice, role: .task, bot: bot, original: job.choice)
        if job.choice != choice { job.workerDecision = nil }
        job.choice = choice
      }
      _ = try library.account(job.choice, for: bot.id, home: home)
      job.prompt = (edits[row.id] ?? job.prompt).trimmingCharacters(in: .whitespacesAndNewlines)
      if job.prompt != item.proposal?.prompt { job.workerDecision = nil }
      guard !job.prompt.isEmpty else { throw MantaError("渡す内容を入力してください。") }
      return job
    }
    if continuous {
      guard let key = first.workID, let item = executionItem(key), let receipt = item.receipt,
            receipt.botID == bot.id, item.delegations.isEmpty, workItem(key)?.goal == nil
      else { throw MantaError("このタスクは実行方法を変更できません。") }
      try startGoal(jobs.map(\.prompt).joined(separator: "\n"), bot: bot, projects: jobs.map(\.project),
                    origin: receipt.origin, waiting: key)
    }
    for (row, job) in zip(rows, jobs) {
      if let i = pending.firstIndex(where: { $0.id == row.id }) {
        pending[i].action = .worker(job)
        answer(row, 0)
      }
    }
  }
}
