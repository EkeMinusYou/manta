import SwiftUI

struct PersonalConversation: View {
  @EnvironmentObject private var store: Store

  var body: some View {
    VStack(spacing: 0) {
      if store.showsMainSetup, let bot = store.mainBot {
        MainChatSetup(bot: bot)
      } else {
        conversation
      }
    }
  }

  @ViewBuilder private var conversation: some View {
    if let bot = store.mainBot {
      ConversationTimeline(bot: bot) { id in
        if let job = store.library.jobs.first(where: { $0.id == id }) { store.showJob(job) }
      }.id(bot.id)
      if let approval = store.focusedApproval {
        ApprovalPanel(item: approval)
          .id(approval.id).fixedSize(horizontal: false, vertical: true)
      }
      if store.needsMainAccount {
        Button("会話用のアカウントを設定") { store.openConversationSettings() }
          .mantaButtonStyle(.manta(.primary)).padding(.vertical, 18)
      } else {
        ConversationComposer(bot: bot)
      }
    } else {
      Button("Bot を作成") { store.sheet = .newBot }.mantaButtonStyle(.manta(.primary))
        .frame(maxHeight: .infinity)
    }
  }
}

private struct MainChatSetup: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @State private var selected = ""
  let bot: Bot

  var body: some View {
    VStack(spacing: 18) {
      BotAvatar(size: 62, colorIndex: store.bots.firstIndex(of: bot) ?? 0)
      Text("\(bot.name) とチャットを始める")
        .font(display.ui(22, .bold)).lineLimit(2).accessibilityAddTraits(.isHeader)
      if store.accounts.isEmpty {
        Text("普段使っている CLI のアカウントを追加しましょう。")
          .font(display.ui(14)).foregroundStyle(Color.mantaMuted)
        Button("アカウントを設定") { store.openConversationSettings() }
          .mantaButtonStyle(.manta(.primary))
      } else {
        Text("メイン担当に利用を許可するアカウントを選んでください。")
          .font(display.ui(14)).foregroundStyle(Color.mantaMuted)
        ChoiceMenu(label: "会話用のアカウント", selection: $selected,
                   options: store.accounts.map(DropdownOption.account))
          .frame(maxWidth: 320)
        let account = store.accounts.first { $0.id == selected }
        Button("このアカウントで始める") {
          if let account, store.setChatChoice(account.chatDefault) { store.navigate(.chat) }
        }.mantaButtonStyle(.manta(.primary)).disabled(account == nil)
        Button("アカウント設定を開く") { store.openSettings(.accounts) }.mantaButtonStyle(.manta(.link))
      }
    }
    .multilineTextAlignment(.center)
    .padding(24).frame(maxWidth: 490)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .id(bot.id)
  }
}

struct Dashboard: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var hub: ServiceHub
  @Environment(\.conversationLayout) private var layout
  @Environment(\.display) private var display
  @State private var showingAgenda = false
  let hasInspector: Bool

  var body: some View {
    let items = store.visibleTasks
    let active = items.filter(\.active)
    let recent = items.filter { !$0.active }
    DeskScroll {
      if !hasInspector {
        compactAgenda
        if showingAgenda { Agenda() }
      }
      HStack {
        DeskTitle("進行中の仕事")
        Spacer()
        Button("タスクを開く") { store.navigate(.requests) }.mantaButtonStyle(.manta(.link))
      }
      if active.isEmpty {
        idle
      } else {
        VStack(spacing: 0) {
          ForEach(active.prefix(5)) { item in WorkRow(item: item) }
        }
        if active.count > 5 {
          Button("ほか \(active.count - 5) 件を確認") { store.navigate(.requests) }.mantaButtonStyle(.manta(.link))
        }
      }
      if !recent.isEmpty {
        DeskLabel("最近の依頼")
        VStack(spacing: 0) {
          ForEach(recent.prefix(layout.compactHeight ? 3 : 5)) { item in WorkRow(item: item) }
        }
      }
    }
  }

  private var compactAgenda: some View {
    TimelineView(.everyMinute) { clock in
      let connections = hub.connections(for: [.calendar])
      let event = hub.events(on: clock.date).first { !$0.allDay && ($0.end ?? $0.date) > clock.date }
      let complete = connections.allSatisfy { hub.snapshots[$0.id]?.complete == true }
      Button {
        if connections.isEmpty { store.navigate(.services) }
        else {
          showingAgenda.toggle()
          if showingAgenda { store.agendaDay = 0 }
        }
      } label: {
        HStack(spacing: 9) {
          Image(systemName: "calendar")
          if connections.isEmpty {
            Text("Google Calendar を連携")
          } else if showingAgenda {
            Text("予定を閉じる")
          } else {
            if !complete { Image(systemName: "exclamationmark.circle") }
            if let event {
              Text(event.date, format: .dateTime.hour().minute()).monospacedDigit()
              Text(verbatim: event.title)
            } else {
              Text("今日の予定")
            }
          }
          Spacer(minLength: 0)
          Image(systemName: connections.isEmpty ? "chevron.right" : showingAgenda ? "chevron.up" : "chevron.down")
        }.lineLimit(1).font(display.ui(13, .semibold)).foregroundStyle(display.accent.ink)
          .padding(.horizontal, 12).frame(minHeight: 36)
          .background(display.accent.tint, in: RoundedRectangle(cornerRadius: 8))
      }.mantaButtonStyle(DeskRowStyle())
    }
  }

  @ViewBuilder private var idle: some View {
    if store.bots.isEmpty {
      DeskNote("Bot を作成すると、チャットや作業の依頼を始められます。")
      Button("Bot を作成") { store.sheet = .newBot }.mantaButtonStyle(.manta(.secondary))
    } else {
      DeskNote("今は実行中の仕事がありません。")
      HStack {
        Button("新規タスク") { store.sheet = .work }.mantaButtonStyle(.manta(.secondary))
        Button("仕事を予約") { store.editSchedule() }.mantaButtonStyle(.manta(.link))
      }
    }
  }
}

struct HandoffPanel: View {
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  @EnvironmentObject private var store: Store
  let approval: Approval
  let handoff: Handoff

  private var selected: Assignment? {
    let id = store.handoffTargets[approval.id] ?? handoff.suggestedID
    return handoff.choices.first { $0.id == id && store.assignments.contains($0) }
  }
  private var text: String { store.handoffText[approval.id] ?? handoff.instructions }

  var body: some View {
    VStack(alignment: .leading, spacing: layout.compactHeight ? 6 : 11) {
      HStack {
        Label("タスクの開始前に確認", systemImage: "checkmark.shield")
          .font(display.ui(15, .bold)).foregroundStyle(Color.mantaWarning)
        Spacer()
        if store.approvals.count > 1 {
          Button("承認待ち \(store.approvals.count) 件") { store.navigate(.approvals) }
            .mantaButtonStyle(.manta(.link))
        }
      }
      let available = handoff.choices.filter { store.assignments.contains($0) }
      if available.isEmpty {
        DeskNote("この仕事を任せられる Bot がいません。プロジェクトとアカウントを設定してください。", warning: true)
      } else {
        ChoiceMenu(label: "担当とプロジェクト", selection: Binding(
          get: { selected?.id ?? "" }, set: { store.handoffTargets[approval.id] = $0 }),
          options: [.init("", "担当とプロジェクトを選択")] + available.map(option))
        if let selected {
          let account = store.accounts.first { $0.id == selected.choice.accountID }
          let mode = selected.choice.mode.isEmpty ? "既定の権限" : selected.choice.mode
          Text((account?.label ?? selected.choice.accountID) + " · " + mode + "　" + selected.project.path)
            .font(display.ui(12, .medium)).foregroundStyle(Color.mantaMuted)
            .truncationMode(.middle).lineLimit(1).help(selected.project.path)
        }
      }
      TextField("依頼文", text: Binding(
        get: { text }, set: { store.handoffText[approval.id] = $0 }), axis: .vertical)
        .lineLimit(1...(layout.compactHeight ? 2 : 4)).modifier(MantaField())
      HStack {
        if !layout.compactHeight {
          Text("依頼文と共有ノートを渡し、結果をここに返します。")
            .font(display.ui(12)).foregroundStyle(Color.mantaMuted).lineLimit(2)
        }
        Spacer(minLength: 0)
        Button("下書きに戻す") { store.returnHandoff(approval.id, text: text) }
          .mantaButtonStyle(.manta(.plain))
        Button("タスク開始") {
          if let selected { _ = store.confirmHandoff(approval.id, assignment: selected, task: text) }
        }.mantaButtonStyle(.manta(.primary))
          .disabled(selected == nil || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          .help("依頼文と共有ノートを渡し、結果をここに返します。")
      }
    }.padding(layout.compactHeight ? 12 : 17)
      .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 14))
      .padding(.horizontal, 30).padding(.vertical, 8)
      .frame(maxWidth: layout.columnWidth)
  }

  private func option(_ assignment: Assignment) -> DropdownOption<String> {
    let name = store.bots.first { $0.id == assignment.botID }?.name ?? "Bot"
    return .init(assignment.id, name + " · " + assignment.project.name, symbol: "folder",
                 detail: assignment.choice.accountID + " · " + assignment.project.path)
  }
}
