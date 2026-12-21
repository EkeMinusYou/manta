import SwiftUI

struct PersonalConversation: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  let hasInspector: Bool

  var body: some View {
    let overview = store.page == .today && !store.todayChatVisible && store.focusedApproval == nil
    if let bot = store.bot {
      VStack(spacing: 0) {
        if overview {
          TodayOverview(hasInspector: hasInspector)
        } else {
          if store.page == .today {
            HStack {
              DeskTitle("チャット", size: 18)
              Spacer()
              expandChat
            }.padding(.horizontal, 32).padding(.top, 12)
          }
          ConversationTimeline(bot: bot) { id in
            if let job = store.library.jobs.first(where: { $0.id == id }) { store.showJob(job) }
          }
        }
        if let approval = store.focusedApproval {
          Group {
            if let handoff = approval.handoff {
              HandoffPanel(approval: approval, handoff: handoff)
            } else {
              ApprovalPanel(item: approval)
            }
          }
          .id(approval.id).fixedSize(horizontal: false, vertical: true)
        }
        if overview {
          HStack {
            DeskTitle("チャット", size: 20)
            Spacer()
            expandChat
          }.padding(.horizontal, 36).padding(.vertical, 12)
        }
        ConversationComposer(bot: bot)
      }
    }
  }

  private var expandChat: some View {
    Button { store.navigate(.chat) } label: {
      Label("チャットを開く", systemImage: "arrow.up.left.and.arrow.down.right")
    }.buttonStyle(.manta(.link))
  }
}

private struct TodayOverview: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var hub: ServiceHub
  @Environment(\.conversationLayout) private var layout
  @Environment(\.display) private var display
  @State private var showingAgenda = false
  let hasInspector: Bool

  var body: some View {
    let items = store.workItems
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
        Button("依頼と結果を開く") { store.navigate(.requests) }.buttonStyle(.manta(.link))
      }
      if active.isEmpty {
        idle
      } else {
        VStack(spacing: 0) {
          ForEach(active.prefix(5)) { item in WorkRow(item: item) }
        }
        if active.count > 5 {
          Button("ほか \(active.count - 5) 件を確認") { store.navigate(.requests) }.buttonStyle(.manta(.link))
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
      }.buttonStyle(DeskRowStyle())
    }
  }

  @ViewBuilder private var idle: some View {
    if store.bots.isEmpty {
      DeskNote("質問や資料の下書きは、下のチャットから始められます。プロジェクトの作業を任せるには、担当する Bot を作成してください。")
      Button("Bot を作成") { store.sheet = .newBot }.buttonStyle(.manta(.secondary))
    } else {
      DeskNote("今は実行中の仕事がありません。")
      HStack {
        Button("新しい依頼") { store.sheet = .work }.buttonStyle(.manta(.secondary))
        Button("仕事を予約") { store.editSchedule() }.buttonStyle(.manta(.link))
      }
    }
  }
}

struct ChatSetup: View {
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @State var choice: Choice

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      DeskTitle("チャットの設定")
      DeskNote("「今日」と「チャット」で使います。Bot ごとの会話、記憶、作業先は共有しません。")
      if store.accounts.isEmpty {
        DeskNote("最初のアカウントを登録して、CLI にログインしてください。")
        RegisterAccount(compact: true) { registered in choice = registered.chatDefault }
      } else {
        ChoiceMenu(
          label: "チャットで使うアカウント",
          selection: Binding(get: { choice.accountID }, set: { id in
            choice = store.accounts.first { $0.id == id }?.chatDefault ?? Choice()
          }), options: [.init("", "アカウントを選択")] + store.accounts.map(DropdownOption.account))
        if let account = store.accounts.first(where: { $0.id == choice.accountID }) {
          HStack {
            DeskLabel("認証")
            Spacer()
            LoginButton(account: account, compact: true)
          }
          SettingsLine(title: "モデル") {
            TextField("既定のモデル", text: $choice.model).modifier(MantaField())
          }
          SettingsLine(title: "権限") {
            ChoiceMenu(label: "権限", selection: $choice.mode,
                       options: DropdownOption.permissions(for: account.provider, current: choice.mode)
                        .filter { account.chatModes.contains($0.id) })
          }
          DeskNote("会話を別のアカウントで続ける場合も履歴は残り、直近の発言が新しい利用先に送られます。")
        }
      }
      if !store.showsSettings && !store.accounts.isEmpty {
        Button("アカウントを登録・管理…") {
          store.sheet = nil
          store.openSettings(.accounts)
        }.buttonStyle(.manta(.link))
      }
      if store.turns[Library.chatID] != nil {
        DeskNote("応答が終わると設定を変更できます。")
      }
      Hairline()
      HStack {
        Spacer()
        Button("キャンセル", role: .cancel) { dismiss() }.buttonStyle(.manta(.plain))
          .keyboardShortcut(.cancelAction)
        Button("保存") {
          if store.setChatChoice(choice) { dismiss() }
        }
        .buttonStyle(.manta(.primary, width: 90)).keyboardShortcut("s")
        .disabled(store.turns[Library.chatID] != nil || choice == (store.library.chatChoice ?? Choice()))
      }
    }.frame(width: 462).padding(28).background(Color.mantaSurface)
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
        Label("ワーカーに渡す内容", systemImage: "checkmark.shield")
          .font(display.ui(15, .bold)).foregroundStyle(Color.mantaWarning)
        Spacer()
        if store.approvals.count > 1 {
          Button("承認待ち \(store.approvals.count) 件") { store.navigate(.approvals) }
            .buttonStyle(.manta(.link))
        }
      }
      let available = handoff.choices.filter { store.assignments.contains($0) }
      if available.isEmpty {
        DeskNote("この仕事を任せられる Bot がいません。作業先とアカウントを設定してください。", warning: true)
      } else {
        ChoiceMenu(label: "担当と作業先", selection: Binding(
          get: { selected?.id ?? "" }, set: { store.handoffTargets[approval.id] = $0 }),
          options: [.init("", "担当と作業先を選択")] + available.map(option))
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
          Text("依頼文だけを渡し、結果はこのチャットにも届きます。")
            .font(display.ui(12)).foregroundStyle(Color.mantaMuted).lineLimit(2)
        }
        Spacer(minLength: 0)
        Button("下書きに戻す") { store.returnHandoff(approval.id, text: text) }
          .buttonStyle(.manta(.plain))
        Button("ワーカーを開始") {
          if let selected { _ = store.confirmHandoff(approval.id, assignment: selected, task: text) }
        }.buttonStyle(.manta(.primary))
          .disabled(selected == nil || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          .help("依頼文だけを渡し、結果はこのチャットにも届きます。")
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
