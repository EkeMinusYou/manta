import SwiftUI

struct ApprovalPanel: View {
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  @EnvironmentObject private var store: Store
  let item: Approval
  @State private var details = false

  private var job: Job? { item.proposal ?? store.jobs.first { $0.id == item.jobID } }

  private var command: String? {
    guard let data = try? JSONSerialization.jsonObject(with: Data(item.detail.utf8)) as? WireObject,
      let command = data["command"] as? String
    else { return nil }
    return [command, data["reason"] as? String].compactMap { $0 }.joined(separator: "\n")
  }

  private var context: String {
    let choice = job?.choice ?? store.bot?.main
    let account = store.accounts.first { $0.id == choice?.accountID }
    return [job?.project.name ?? store.bot?.name, account?.label, choice?.model, choice?.mode]
      .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "  ·  ")
  }

  var body: some View {
    let commandText = command
    let compact = layout.compactHeight
    let maxHeight: CGFloat = compact ? 76 : 100
    let summary = item.proposal?.prompt ?? commandText ?? item.detail
    let title =
      item.proposal != nil ? "ワーカーに依頼しますか？" : (commandText == nil ? "実行内容を確認" : "コマンドの実行を確認")
    VStack(alignment: .leading, spacing: compact ? 6 : 10) {
      HStack {
        HStack(spacing: 10) {
          Image(systemName: "checkmark.shield").foregroundStyle(Color.mantaWarning)
          Text(title).font(display.ui(16, .bold))
        }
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
          }.menuStyle(.borderlessButton).fixedSize()
        }
      }
      Text(context).foregroundStyle(Color.mantaMuted).font(display.ui(13, .medium))
        .lineLimit(1).truncationMode(.middle).help(context)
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
        Button("詳細") { details = true }.buttonStyle(.manta(.link))
          .popover(isPresented: $details) {
            ScrollView {
              Text(verbatim: item.detail).font(display.monospace).textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading).padding(16)
            }.frame(width: 480, height: 300).background(Color.mantaSurface)
          }
        Spacer(minLength: 4)
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 10) { choices }.fixedSize()
          HStack(spacing: 4) { choices }.controlSize(.small).fixedSize()
          Menu {
            choices
          } label: {
            HStack {
              Text("回答を選ぶ")
              Image(systemName: "chevron.down").font(.caption)
            }
          }.menuStyle(.button).menuIndicator(.hidden).buttonStyle(.manta(.outline)).fixedSize()
        }
      }.padding(.top, compact ? 2 : 6)
    }
    .padding(.horizontal, 18).padding(.vertical, compact ? 10 : 18.5)
    .background(Color.mantaCaution, in: RoundedRectangle(cornerRadius: 14))
    .padding(.horizontal, 28).padding(.top, compact ? 8 : 18).padding(.bottom, compact ? 10 : 22)
    .frame(maxWidth: layout.columnWidth)
  }

  @ViewBuilder private var choices: some View {
    let primary = item.options.firstIndex(of: item.proposal == nil ? "今回のみ許可" : "ワーカーを開始")
    ForEach(item.options.indices, id: \.self) { index in
      if index != primary {
        Button(item.options[index]) { store.answer(item, index) }.buttonStyle(.manta(.plain))
      }
    }
    if !item.options.contains(where: { ["拒否", "中止", "閉じる", "スキップ"].contains($0) }) {
      Button("キャンセル") { store.answer(item, nil) }.buttonStyle(.manta(.plain))
    }
    if let primary {
      Button(item.options[primary]) { store.answer(item, primary) }
        .buttonStyle(.manta(.primary, width: 124))
    }
  }
}
