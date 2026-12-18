import SwiftUI

struct ApprovalPanel: View {
  @EnvironmentObject private var store: Store
  let item: Approval
  @State private var details = false

  private var job: Job? { item.proposal ?? store.jobs.first { $0.id == item.jobID } }

  private var summary: String {
    if let proposal = item.proposal { return proposal.prompt }
    guard let data = try? JSONSerialization.jsonObject(with: Data(item.detail.utf8)) as? WireObject,
      let command = data["command"] as? String
    else { return item.detail }
    return [command, data["reason"] as? String].compactMap { $0 }.joined(separator: "\n")
  }

  private var context: String {
    let choice = job?.choice ?? store.bot?.main
    let account = store.accounts.first { $0.id == choice?.accountID }
    return [job?.project.name ?? store.bot?.name, account?.label, choice?.model, choice?.mode]
      .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "  ·  ")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 9) {
      HStack {
        Label(item.proposal == nil ? "確認が必要です" : "ワーカーに依頼しますか？", systemImage: "checkmark.shield")
          .font(.headline).foregroundStyle(Color.mantaWarning)
        Spacer()
        if store.approvals.count > 1 {
          Menu("確認待ち \(store.approvals.count) 件") {
            ForEach(store.approvals) { entry in
              let work = entry.proposal ?? store.jobs.first { $0.id == entry.jobID }
              Button(
                (work?.project.name ?? store.bot?.name ?? "") + " · "
                  + String(entry.detail.prefix(40))
              ) {
                store.focusedApprovalID = entry.id
              }
            }
          }.fixedSize()
        }
      }
      Text(context).foregroundStyle(Color.mantaMuted).font(.callout).lineLimit(1).help(context)
      ScrollView {
        Text(summary).font(.system(size: 13, design: item.proposal == nil ? .monospaced : .default))
          .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(10)
      }
      .frame(minHeight: 38, idealHeight: 56, maxHeight: 100)
      .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 7))
      HStack {
        Button("詳細") { details = true }.buttonStyle(.borderless)
          .popover(isPresented: $details) {
            ScrollView {
              Text(item.detail).font(.system(.body, design: .monospaced)).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading).padding(16)
            }.frame(width: 480, height: 300)
          }
        Spacer(minLength: 4)
        ViewThatFits(in: .horizontal) {
          HStack { choices }.fixedSize()
          Menu("回答を選ぶ") { choices }.fixedSize()
        }
      }
    }
    .padding(14)
    .background(Color.mantaWarning.opacity(0.10), in: RoundedRectangle(cornerRadius: 14))
    .padding(.horizontal, 22).padding(.bottom, 10).frame(maxWidth: 820)
  }

  @ViewBuilder private var choices: some View {
    ForEach(Array(item.options.enumerated()), id: \.offset) { index, option in
      Button(option) { store.answer(item, index) }
    }
    if !item.options.contains(where: { ["拒否", "中止", "閉じる", "スキップ"].contains($0) }) {
      Button("キャンセル") { store.answer(item, nil) }
    }
  }
}
