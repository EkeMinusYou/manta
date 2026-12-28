import SwiftUI

struct DelegationProgress: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  let item: WorkItem

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top, spacing: 10) {
        DeskTitle(String(item.title.prefix(160)), size: 20)
        Spacer(minLength: 4)
        StatusPill(value: item.status)
      }
      if let owner = item.receipt?.botName {
        Text(item.active ? "\(owner) が結果をまとめます" : "\(owner) に結果を返しました")
          .font(display.ui(14, .medium)).foregroundStyle(Color.mantaMuted)
          .padding(.top, 7).padding(.bottom, 20)
      }
      ForEach(item.delegations) { delegation in
        let jobs = item.jobs.filter { $0.delegationID == delegation.id }
        let proposals = item.approvals.filter { $0.proposal?.delegationID == delegation.id }
        DelegatedBotRow(entry: delegation, workID: item.id,
          approval: item.approvals.first { $0.delegation?.id == delegation.id || $0.turnKey == delegation.key })
        ChildProgress(rows: store.turns[delegation.key]?.children ?? delegation.children ?? [])
        ForEach(proposals) { approval in
          if let job = approval.proposal {
            ProgressEntry(symbol: "folder", name: job.project.name, caption: job.prompt,
                          status: "承認待ち") { store.showApproval(approval) }
              .padding(.leading, 33)
          }
        }
        ForEach(jobs) { job in
          let confirmation = item.approvals.first { $0.jobID == job.id }
          ProgressEntry(symbol: "folder", name: job.project.name, caption: "\(delegation.name) のワーカー",
                        status: confirmation == nil ? job.status : "承認待ち") {
            if let confirmation { store.showApproval(confirmation) } else { store.showJob(job) }
          }.padding(.leading, 33)
        }
      }
      Hairline()
    }
  }
}

private struct DelegatedBotRow: View {
  @EnvironmentObject private var store: Store
  let entry: Delegation
  let workID: String
  let approval: Approval?
  @State private var instruction: String?
  @State private var stopping = false

  var body: some View {
    let active = entry.outcome == nil && entry.state != .proposed
    let status = approval == nil ? (active ? "実行中" : entry.label) : "承認待ち"
    let caption = instruction ?? approval?.detail ??
      store.library.conversation(entry.botID)?.responsibility ?? entry.choice.accountID
    HStack(spacing: 8) {
      ProgressEntry(symbol: "person.crop.square", name: entry.name, caption: caption, status: status) {
        if let approval {
          store.showApproval(approval)
        } else if let message = entry.problemID ?? entry.resultID ?? entry.requestID {
          store.showMessage(in: entry.botID, id: message)
        } else if let receipt = store.executionItem(workID)?.receipt {
          store.showMessage(in: receipt.botID, id: receipt.origin)
        }
      }
      if active {
        Button { stopping = true } label: { Image(systemName: "stop.circle") }
          .mantaButtonStyle(PanelButton()).foregroundStyle(Color.mantaMuted)
          .help("\(entry.name) の依頼を中断").accessibilityLabel("\(entry.name) の依頼を中断")
          .mantaDialog(isPresented: $stopping) {
            MantaDialog(title: "依頼を中断しますか？", icon: "stop.circle", subject: entry.name,
              message: "この依頼で担当中のワーカーも停止します。",
              confirm: .init("中断", destructive: true) { store.stopDelegation(entry, in: workID) })
          }
      }
    }.task(id: entry.requestID) {
      guard let id = entry.requestID, let message = try? store.history(entry.botID).message(id) else { return }
      instruction = message.text.split(separator: "\n", maxSplits: 1).last.map(String.init)
    }
  }
}

private struct ProgressEntry: View {
  @Environment(\.display) private var display
  let symbol: String
  let name: String
  let caption: String
  let status: String
  let action: () -> Void

  var body: some View {
    let warning = ["承認待ち", "失敗", "未実行", "中断"].contains(status)
    VStack(spacing: 0) {
      Hairline()
      Button(action: action) {
        HStack(spacing: 14) {
          Image(systemName: symbol).foregroundStyle(display.accent.ink).frame(width: 20)
          VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: name).font(display.ui(15, .bold)).lineLimit(1)
            Text(verbatim: caption).font(display.ui(13, .medium)).foregroundStyle(Color.mantaMuted)
              .lineLimit(1)
          }.frame(maxWidth: .infinity, alignment: .leading)
          Text(status).font(display.ui(13, .semibold))
            .foregroundStyle(warning ? Color.mantaWarning : display.accent.ink).fixedSize()
          Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.mantaMuted)
        }.padding(.vertical, 8).frame(minHeight: 63)
      }.mantaButtonStyle(DeskRowStyle())
    }
  }
}
