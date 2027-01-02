import SwiftUI

struct ApprovalPanel: View {
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  @EnvironmentObject private var store: Store
  let item: Approval
  @State private var details = false
  @State private var reviewing = false

  private var job: Job? { item.proposal ?? store.library.jobs.first { $0.id == item.jobID } }

  private var context: String {
    let owner = store.library.conversation(item.botID)
    let choice = job?.choice ?? owner?.main
    let account = store.accounts.first { $0.id == choice?.accountID }
    return [job?.project.name ?? owner?.name, account?.label, choice?.modelDescription, choice?.mode]
      .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "  ·  ")
  }

  var body: some View {
    switch item.action {
    case .delegate(let delegation):
      DelegationPanel(approval: item, delegation: delegation)
        .padding(.horizontal, 28).padding(.vertical, layout.compactHeight ? 8 : 15)
        .frame(maxWidth: layout.columnWidth)
    case .handoff(let handoff):
      HandoffPanel(approval: item, handoff: handoff)
    case .worker:
      regularApproval
        .mantaSheet(isPresented: $reviewing) {
          TaskProposalEditor(first: item).environmentObject(store).presentationSizing(.fitted)
        }
    case .permission:
      regularApproval
    }
  }

  @ViewBuilder private var regularApproval: some View {
    let commandText = item.commandText
    let compact = layout.compactHeight
    let maxHeight: CGFloat = compact ? 76 : 100
    let summary = item.proposal?.prompt ?? commandText ?? item.detail
    let title =
      item.proposal != nil ? "タスクを開始しますか？" : (commandText == nil ? "実行内容を確認" : "コマンドの実行を確認")
    VStack(alignment: .leading, spacing: compact ? 6 : 10) {
      HStack {
        HStack(spacing: 10) {
          Image(systemName: "checkmark.shield").foregroundStyle(Color.mantaWarning)
          Text(title).font(display.ui(16, .bold))
        }
        Spacer()
        if store.approvals.count > 1 {
          DropdownButton(
            label: "確認待ちの作業", value: "確認待ち \(store.approvals.count) 件", style: .inline
          ) { _ in
            DropdownList(
              options: store.approvals.map(approvalOption),
              selection: item.id, width: 356
            ) { id in
              if store.approvals.contains(where: { $0.id == id }) { store.focusedApprovalID = id }
            }
          }.fixedSize()
        }
      }
      Text(context).foregroundStyle(Color.mantaMuted).font(display.ui(13, .medium))
        .lineLimit(1).truncationMode(.middle).help(context)
      if let reason = item.proposal?.workerDecision?.reason {
        Text("選定理由　" + reason).font(display.ui(13)).lineLimit(2).help(reason)
      }
      let body = Text(verbatim: summary)
        .font(item.proposal == nil ? display.monospace : display.ui(14))
        .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14).padding(.vertical, compact ? 8 : 12)
      ViewThatFits(in: .vertical) {
        body.fixedSize(horizontal: false, vertical: true)
        ScrollView { body }.frame(height: maxHeight)
      }
      .frame(minHeight: compact ? 40 : 44, maxHeight: maxHeight)
      .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 8))
      .padding(.top, compact ? 2 : 8)
      HStack {
        if item.proposal != nil {
          Button("内容を編集") { reviewing = true }.mantaButtonStyle(.manta(.link))
        }
        Button("詳細") { details = true }.mantaButtonStyle(.manta(.link))
          .mantaPopover(isPresented: $details) {
            ScrollView {
              Text(verbatim: item.detail).font(display.monospace).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading).padding(16)
            }.frame(width: 480, height: 300).background(Color.mantaSurface)
          }
        Spacer(minLength: 4)
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 10) { choices }.fixedSize()
          HStack(spacing: 4) { choices }.controlSize(.small).fixedSize()
          DropdownButton(label: "回答を選ぶ", value: "回答を選ぶ", style: .outline) { _ in
            DropdownList(options: item.answerOptions, width: 332) { index in
              store.answer(item, index)
            }
          }.fixedSize()
        }
      }.padding(.top, compact ? 2 : 6)
    }
    .padding(.horizontal, 18).padding(.vertical, compact ? 10 : 18.5)
    .background(Color.mantaCaution, in: RoundedRectangle(cornerRadius: 14))
    .padding(.horizontal, 28).padding(.top, compact ? 8 : 18).padding(.bottom, compact ? 10 : 22)
    .frame(maxWidth: layout.columnWidth)
  }

  private func approvalOption(_ entry: Approval) -> DropdownOption<UUID> {
    let work = entry.proposal ?? store.jobs.first { $0.id == entry.jobID }
    let title = entry.delegation?.name ?? work?.project.name ?? store.bot?.name ?? "Bot"
    let summary = entry.proposal?.prompt ?? entry.commandText ?? entry.detail
    return DropdownOption(
      entry.id, title, symbol: work == nil ? "bubble.left" : "folder",
      detail: String(summary.prefix(240)).replacingOccurrences(of: "\n", with: " "))
  }

  private var choices: some View {
    ForEach(item.answerOptions) { option in
      Button(option.title) { store.answer(item, option.id) }
        .mantaButtonStyle(
          option.id != nil && option.id == item.primaryAnswer
            ? .manta(.primary, width: 124) : .manta(.plain))
    }
  }
}

extension Approval {
  var commandText: String? {
    let parts = detail.split(separator: "\n", maxSplits: 1)
    let child = parts.count == 2 && detail.hasPrefix("サブエージェント · ") ? String(parts[0]) : nil
    let payload = child == nil ? detail : String(parts[1])
    guard let data = try? JSONSerialization.jsonObject(with: Data(payload.utf8)) as? WireObject,
      let command = data["command"] as? String
    else { return nil }
    return [child, command, data["reason"] as? String].compactMap { $0 }.joined(separator: "\n")
  }

  var primaryAnswer: Int? {
    options.firstIndex(of: proposal == nil ? "今回のみ許可" : "タスク開始")
  }

  var answerOptions: [DropdownOption<Int?>] {
    let primary = primaryAnswer
    var rows = options.indices.filter { $0 != primary }.map {
      DropdownOption<Int?>($0, options[$0])
    }
    if !options.contains(where: { ["拒否", "中止", "閉じる", "スキップ"].contains($0) }) {
      rows.append(.init(nil, "キャンセル"))
    }
    if let primary { rows.append(.init(primary, options[primary])) }
    return rows
  }
}
