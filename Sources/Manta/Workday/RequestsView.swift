import SwiftUI

struct RequestsView: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var scheduler: Scheduler
  @FocusState private var filtering: Bool

  @State private var searched: ResultSearch?
  @State private var hits = Set<String>()
  @State private var failed = false

  var body: some View {
    let source = WorkItem.collect(jobs: store.library.jobs, runs: scheduler.runs,
                                  receipts: store.library.receipts ?? [], approvals: store.pending)
      .filter { !store.scheduledOnly || $0.run != nil }
    let query = ResultSearch(store.requestFilter, items: source)
    let searching = !query.term.isEmpty && searched != query
    let items = source.filter { item in
      if query.term.isEmpty || (!searching && hits.contains(item.id)) { return true }
      let fields = [item.title, item.assignee(in: store.library), item.status, item.run?.prompt ?? "",
                    item.run?.result ?? ""] + item.accountIDs
      return fields.contains { $0.localizedStandardContains(query.term) }
        || item.jobs.contains { $0.project.path.localizedStandardContains(query.term)
          || $0.prompt.localizedStandardContains(query.term) }
    }
    VStack(spacing: 0) {
      HStack(spacing: 18) {
        Segments(label: "依頼の絞り込み", selection: $store.scheduledOnly,
                 items: [(false, "すべて"), (true, "予約から実行")])
          .frame(width: 238)
        Spacer(minLength: 0)
        HStack(spacing: 8) {
          Button { filtering = true } label: { Image(systemName: "magnifyingglass") }
            .buttonStyle(.plain).keyboardShortcut("f").help("検索（⌘F）").accessibilityLabel("依頼を検索")
          TextField("依頼・担当・結果を検索", text: $store.requestFilter)
            .textFieldStyle(.plain).font(display.ui(13)).focused($filtering)
          if !store.requestFilter.isEmpty {
            Button { store.requestFilter = "" } label: { Image(systemName: "xmark.circle.fill") }
              .buttonStyle(.plain).help("検索を解除").accessibilityLabel("検索を解除")
          }
        }.foregroundStyle(Color.mantaMuted).fieldBorder(focused: filtering).frame(maxWidth: 290)
      }.padding(.horizontal, 32).padding(.top, 20).padding(.bottom, 10)
      ScrollViewReader { proxy in
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 0) {
            if let error = scheduler.error { DeskNote(error, warning: true).padding(.vertical, 14) }
            if failed && !query.term.isEmpty && !searching {
              DeskNote("一部の結果本文を読み込めませんでした。依頼名と担当からも検索できます。", warning: true)
                .padding(.vertical, 10)
            }
            if searching {
              ProgressView("結果の本文を検索中…").controlSize(.small).padding(.vertical, 12)
            } else if items.isEmpty { empty }
            ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
              VStack(alignment: .leading, spacing: 0) {
                if index == 0 || !sameDay(items[index - 1], item) {
                  Group {
                    if let date = item.startedAt {
                      Text(date, format: .dateTime.year().month().day().weekday())
                    } else {
                      Text(item.active ? "確認が必要な仕事" : "以前の依頼")
                    }
                  }.font(display.ui(17, .bold)).padding(.top, 26).padding(.bottom, 9)
                }
                WorkRow(item: item, showsDate: true)
              }.id(item.id)
            }
          }.padding(.horizontal, 36).padding(.bottom, 34)
        }.id(store.scheduledOnly)
        .task(id: query) {
          let anchor = store.requestAnchor
          do {
            if !query.term.isEmpty {
              try await Task.sleep(for: .milliseconds(160))
              let fresh = try await query.matches(in: store)
              try Task.checkCancellation()
              hits = fresh
            } else { hits = [] }
            failed = false
          } catch {
            guard !Task.isCancelled else { return }
            hits = []
            failed = true
          }
          searched = query
          if let anchor {
            await Task.yield()
            guard !Task.isCancelled else { return }
            proxy.scrollTo(anchor, anchor: .center)
            store.requestAnchor = nil
          }
        }
      }
    }
  }

  private func sameDay(_ a: WorkItem, _ b: WorkItem) -> Bool {
    guard let first = a.startedAt, let second = b.startedAt else {
      return a.startedAt == b.startedAt && a.active == b.active
    }
    return Calendar.current.isDate(first, inSameDayAs: second)
  }

  private var empty: some View {
    VStack(alignment: .leading, spacing: 15) {
      if !store.requestFilter.isEmpty {
        DeskTitle("一致する依頼がありません")
        Button("検索を解除") { store.requestFilter = "" }.buttonStyle(.manta(.link))
      } else if store.scheduledOnly {
        DeskTitle("予約の実行履歴はまだありません")
        Button("スケジュールを見る") { store.navigate(.schedules) }.buttonStyle(.manta(.link))
      } else {
        DeskTitle("依頼した仕事はここに残ります")
        DeskNote("チャットで作った資料、ワーカーに任せた作業、予約した仕事の結果をまとめて確認できます。")
        Button("チャットを開く") { store.navigate(.chat) }.buttonStyle(.manta(.secondary))
      }
    }.padding(.top, 34)
  }
}

struct WorkRow: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  let item: WorkItem
  var showsDate = false
  @State private var excerpt: String?

  private var summary: String {
    let owner = item.assignee(in: store.library)
    let label: String
    if !item.approvals.isEmpty {
      label = "確認が必要です"
    } else if !item.delegations.isEmpty {
      let count = item.delegations.filter { $0.outcome == .completed }.count
      label = "\(count) / \(item.delegations.count) 件完了"
    } else if let job = item.jobs.first(where: \.active) {
      label = store.turns[job.id]?.activity ?? job.status
    } else if let run = item.run {
      label = run.result?.components(separatedBy: "\n").first ?? "予約から実行"
    } else if let excerpt, !excerpt.isEmpty {
      label = excerpt
    } else if !item.jobs.isEmpty {
      label = item.jobs.map(\.project.name).joined(separator: "・")
    } else {
      label = item.receipt?.botID == store.mainBotID ? "チャット" : "会話から"
    }
    return owner + "　·　" + label
  }

  var body: some View {
    let job = item.jobs.first { $0.resultMessageID != nil }
    let result = job.flatMap { job in job.resultMessageID.map { (job.botID, $0) } }
      ?? item.receipt.flatMap { entry in entry.response.map { (entry.botID, $0) } }
    row.task(id: result?.1) {
      excerpt = nil
      guard item.run == nil, let (conversation, id) = result,
            let text = try? store.history(conversation).excerpt(id) else { return }
      let lines = text.split(whereSeparator: \.isNewline)
      // A worker result starts with the project and status already shown in this row.
      excerpt = (job == nil ? lines.first : lines.dropFirst().first ?? lines.first).map(String.init)
    }
  }

  @ViewBuilder private var row: some View {
    let warning = !item.approvals.isEmpty
    let title = String(item.title.prefix(240))
    let symbol = warning ? "checkmark.shield" : item.run == nil ? "doc.text" : "calendar.badge.clock"
    if !showsDate {
      DeskRow(symbol: symbol, title: title, caption: summary, status: item.status, warning: warning) {
        store.navigate(.request(item.id))
      }
    } else {
      Button {
        store.navigate(.request(item.id))
      } label: {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
          Group {
            if let start = item.startedAt { Text(start, format: .dateTime.hour().minute()) }
            else { Text("—") }
          }
          .font(display.ui(13, .medium)).monospacedDigit().foregroundStyle(Color.mantaMuted)
          .frame(width: 63, alignment: .leading)
          VStack(alignment: .leading, spacing: 10) {
            Text(verbatim: title).font(display.ui(17, .semibold)).lineLimit(2)
            Text(verbatim: summary).font(display.ui(14)).lineLimit(1).foregroundStyle(Color.mantaMuted)
          }
          Spacer(minLength: 0)
          StatusPill(value: item.status)
          Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.mantaMuted)
        }.padding(.horizontal, 12).padding(.vertical, 19)
      }
      .buttonStyle(DeskRowStyle())
      .overlay(alignment: .bottom) { Hairline().padding(.leading, 92) }
    }
  }
}

struct RequestDetails: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var scheduler: Scheduler
  let id: String
  let hasInspector: Bool

  var body: some View {
    let item = WorkItem.collect(jobs: store.library.jobs, runs: scheduler.runs,
                                receipts: store.library.receipts ?? [], approvals: store.pending)
      .first { $0.id == id }
    DeskScroll {
      if let item {
        if !item.delegations.isEmpty {
          DelegationProgress(item: item)
        } else {
          HStack(alignment: .top) {
            DeskTitle(String(item.title.prefix(160)), size: 23)
            Spacer()
            StatusPill(value: item.status)
          }
        }
        if !hasInspector { RequestOrigin(item: item) }
        ForEach(item.approvals.filter { approval in
          approval.delegation == nil && approval.proposal?.delegationID == nil &&
            !item.delegations.contains { $0.key == approval.turnKey } &&
            !item.jobs.contains { $0.id == approval.jobID && $0.delegationID != nil }
        }) { confirmation in PendingRow(approval: confirmation) }
        if let run = item.run {
          if let prompt = run.prompt {
            DeskLabel("依頼内容")
            MessageBody(text: prompt)
          }
          if let result = run.result {
            Hairline()
            DeskTitle("実行結果", size: 18)
            MessageBody(text: result)
          } else {
            DeskNote("実行中です。完了するとこの画面に結果が残ります。")
          }
        }
        if let receipt = item.receipt {
          HistoryText(conversation: receipt.botID, id: receipt.origin, label: "依頼内容")
          if let report = receipt.reportID {
            HistoryText(conversation: receipt.botID, id: report, label: "担当ごとの結果")
          } else if let response = receipt.response {
            HistoryText(conversation: receipt.botID, id: response,
                        label: item.jobs.isEmpty && !item.active ? "回答" : "依頼時の回答")
          }
        }
        let directJobs = item.jobs.filter { $0.delegationID == nil }
        if !directJobs.isEmpty {
          DeskTitle("ワーカー", size: 18)
          ForEach(directJobs) { job in
            VStack(alignment: .leading, spacing: 15) {
              DeskRow(symbol: job.icon, title: job.project.name,
                      caption: job.choice.accountID + " · " + job.prompt, status: job.status) {
                store.showJob(job)
              }
              if item.run == nil, let response = job.resultMessageID {
                HistoryText(conversation: job.botID, id: response, label: "結果")
              } else if item.run == nil && !job.log.isEmpty {
                Text(verbatim: String(job.log.suffix(1700))).textSelection(.enabled)
                  .font(.system(.body, design: .monospaced))
              }
              Button("作業ログと追加指示を開く") { store.showJob(job) }.buttonStyle(.manta(.link))
            }
          }
        }
      } else {
        DeskNote("この依頼は一覧から外れています。")
        Button("依頼と結果へ") { store.navigate(.requests, push: false) }.buttonStyle(.manta(.link))
      }
    }
  }
}

private struct HistoryText: View {
  @EnvironmentObject private var store: Store
  let conversation: String
  let id: String
  let label: String
  @State private var text: String?
  @State private var error: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      DeskLabel(label)
      if let text { MessageBody(text: text) }
      else if let error { DeskNote(error, warning: true) }
      else { ProgressView().controlSize(.small) }
    }.task(id: id) {
      do {
        guard let message = try store.history(conversation).message(id) else {
          throw MantaError("元の発言が見つかりません。")
        }
        text = message.text
      } catch { self.error = error.localizedDescription }
    }
  }
}

struct RequestOrigin: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var scheduler: Scheduler
  let item: WorkItem

  var body: some View {
    VStack(alignment: .leading, spacing: 17) {
      DeskTitle("実行時の担当", size: 18)
      Text(item.assignee(in: store.library)).fontWeight(.semibold)
      if let time = item.startedAt {
        Text(time, format: .dateTime.year().month().day().weekday().hour().minute())
          .foregroundStyle(Color.mantaMuted)
      }
      ForEach(item.accountIDs, id: \.self) { id in
        DeskNote(store.accounts.first { $0.id == id }?.label ?? id)
      }
      if let source = item.source {
        Button { store.showMessage(in: source.conversation, id: source.message) } label: {
          Label("元の発言を読む", systemImage: "bubble.left.and.bubble.right")
        }.buttonStyle(.manta(.link))
      }
      if let owner = item.ownerID, store.bots.contains(where: { $0.id == owner }) {
        Button("担当を見る") { store.navigate(.profile, botID: owner) }.buttonStyle(.manta(.link))
      }
      if let run = item.run {
        Hairline()
        if let entry = scheduler.automations.first(where: { $0.id == run.automationID }) {
          DeskTitle("元の予約", size: 17)
          ScheduleRow(entry: entry, compact: true)
        } else {
          DeskNote("元の予約は削除されました。実行結果は保存されています。")
        }
      }
    }
  }
}

struct PendingList: View {
  @EnvironmentObject private var store: Store
  var body: some View {
    DeskScroll {
      if store.pending.isEmpty { DeskNote("回答が必要な仕事はありません。") }
      else {
        DeskTitle("確認が必要な仕事")
        VStack(spacing: 0) {
          ForEach(store.pending) { item in PendingRow(approval: item) }
        }
      }
    }
  }
}

struct PendingRow: View {
  @EnvironmentObject private var store: Store
  let approval: Approval
  var body: some View {
    let job = approval.proposal ?? store.library.jobs.first(where: { $0.id == approval.jobID })
    let name = store.library.conversation(approval.botID)?.name ?? "以前の担当"
    let destination = approval.delegation.map { $0.name + " · " + $0.choice.accountID }
      ?? job.map { $0.project.name + " · " + $0.choice.accountID } ?? "チャット"
    let title = approval.proposal?.prompt ?? approval.commandText ?? approval.detail
    DeskRow(symbol: "checkmark.shield", title: title, caption: name + " · " + destination,
            status: "承認待ち", warning: true) { store.showApproval(approval) }
  }
}
