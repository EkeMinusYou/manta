import SwiftUI

struct InboxView: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var hub: ServiceHub
  @State private var past = false

  private var kinds: Set<ServiceKind> { store.page == .reviews ? [.github, .gitea] : [.slack] }

  var body: some View {
    let sources = hub.connections(for: kinds)
    let confirmed = sources.allSatisfy { hub.snapshots[$0.id]?.complete == true }
    DeskScroll {
      ServiceWarnings(kinds: kinds)
      if sources.isEmpty {
        DeskTitle(store.page == .reviews ? "レビュー依頼を確認する" : "Slack の投稿を確認する")
        DeskNote(store.page == .reviews
                 ? "GitHub または Gitea を連携すると、自分宛てのレビュー依頼がここに並びます。GitHub はアカウント全体から探せます。"
                 : ServiceKind.slack.explanation)
        Button("サービスを連携") { store.navigate(.services) }.mantaButtonStyle(.manta(.secondary))
      } else if store.page == .reviews {
        DeskTitle("あなた宛てのレビュー")
        list(hub.reviews, empty: confirmed ? "確認した範囲に個人宛てのレビュー依頼はありません。" : nil)
      } else if store.page == .replies {
        DeskTitle("返信の候補")
        DeskNote("メンションの後に同じスレッドで自分の返信が見つからなかった投稿です。")
        list(hub.mentions, empty: confirmed ? "確認した範囲に返信の候補はありません。" : nil)
        if !hub.dismissed.isEmpty {
          Button(past ? "返信不要の投稿を隠す" : "返信不要にした投稿を見る（\(hub.dismissed.count)）") {
            past.toggle()
          }.mantaButtonStyle(.manta(.link))
          if past { list(hub.dismissed, empty: nil) }
        }
      } else {
        DeskTitle("返事を待っている投稿")
        list(hub.watched, empty: confirmed && hub.preferences.watching.isEmpty
             ? "追跡中の投稿はありません。下の自分の投稿から追加できます。" : nil)
        ForEach(Array(hub.preferences.watching).filter { watch in
          !hub.watched.contains { $0.thread == watch }
        }) { watch in
          HStack {
            DeskNote(watch.channel + " · 投稿を確認できません。", warning: true)
            Spacer()
            Button("追跡を解除") { hub.track(watch, false) }.mantaButtonStyle(.manta(.link))
          }
        }
        Hairline()
        DeskTitle("自分の投稿", size: 17)
        list(hub.sent, empty: confirmed ? "確認した範囲に自分の投稿はありません。" : nil)
      }
    }
  }

  @ViewBuilder private func list(_ entries: [InboxItem], empty: String?) -> some View {
    if entries.isEmpty, let empty { DeskNote(empty) }
    LazyVStack(spacing: 0) {
      ForEach(entries) { item in InboxRow(item: item) }
    }
  }
}

struct InboxRow: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var hub: ServiceHub
  let item: InboxItem

  var body: some View {
    let connection = hub.connections.first { $0.id == item.connectionID }
    let name = connection.map { hub.sourceTitle($0) } ?? ""
    let tracked = item.thread.map(hub.preferences.watching.contains) == true
    let stamp = item.allDay ? item.date.workDay + " 終日" : item.date.workTimestamp
    DeskRow(symbol: connection?.kind.icon ?? "doc", title: item.title,
            caption: [name, connection?.name == item.scope ? "" : item.scope, stamp]
              .filter { !$0.isEmpty }.joined(separator: "　·　"),
            status: tracked ? (item.response == nil ? "相手待ち" : "返信あり") : nil) {
      store.navigate(.external(item.id))
    }
  }
}

struct InboxDetails: View {
  @EnvironmentObject private var store: Store
  @EnvironmentObject private var hub: ServiceHub
  let id: String
  let hasInspector: Bool

  var body: some View {
    DeskScroll {
      if let item = hub.items.first(where: { $0.id == id }),
         let connection = hub.connections.first(where: { $0.id == item.connectionID }) {
        ServiceWarnings(kinds: [connection.kind])
        DeskTitle(item.kind == .mention ? "あなた宛ての投稿" :
                    item.kind == .sent ? "自分の投稿" : item.title, size: 23)
        let scope = item.scope == connection.name ? "" : item.scope
        DeskNote([hub.sourceTitle(connection), scope].filter { !$0.isEmpty }.joined(separator: "　·　"))
        if item.kind == .event, let end = item.end {
          let sameDay = Calendar.current.isDate(item.date, inSameDayAs: end)
          let lastDay = end.addingTimeInterval(-1)
          let dayRange = Calendar.current.isDate(item.date, inSameDayAs: lastDay)
            ? item.date.workDay : item.date.workDay + " – " + lastDay.workDay
          let range = item.allDay ? dayRange + "　終日"
            : item.date.workTimestamp + " – " + (sameDay ? end.workTime : end.workTimestamp)
          DeskNote(range + "　" + TimeZone.current.identifier + (item.tentative ? "　仮の予定" : ""))
        } else {
          DeskNote(item.date.workTimestamp)
        }
        if !item.detail.isEmpty { DeskNote(item.detail) }
        if item.kind == .mention || item.kind == .sent {
          Text(verbatim: item.title).textSelection(.enabled).lineSpacing(5)
            .frame(maxWidth: .infinity, alignment: .leading).padding(20)
            .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 12))
          if let response = item.response {
            DeskLabel("直近の返信")
            Text(verbatim: response).textSelection(.enabled).lineSpacing(5)
          }
        }
        let related = hub.matching(item)
        let work = store.workItems.filter { $0.relates(to: item) }
        if !related.isEmpty || !work.isEmpty {
          DeskTitle("関連する仕事", size: 17)
          VStack(spacing: 0) {
            ForEach(related) { other in InboxRow(item: other) }
            ForEach(work) { entry in WorkRow(item: entry) }
          }
          DeskNote("同じ PR のリンクが含まれています。それぞれの状態は個別に確認できます。")
        }
        if let url = item.url {
          Link(destination: url) { Label(connection.kind.rawValue + " で開く", systemImage: "arrow.up.right.square") }
            .mantaButtonStyle(.manta(.link))
        }
        if !hasInspector {
          Hairline()
          RelatedItems(item: item)
        }
      } else {
        DeskNote("現在の取得範囲にこの項目はありません。")
        Button("戻る") { store.goBack() }.mantaButtonStyle(.manta(.link))
      }
    }
  }
}

struct RelatedItems: View {
  @EnvironmentObject private var hub: ServiceHub
  @EnvironmentObject private var store: Store
  @State private var share = false
  let item: InboxItem

  var body: some View {
    VStack(alignment: .leading, spacing: 18) {
      switch item.kind {
      case .review:
        DeskTitle("レビュー依頼", size: 18)
        DeskNote("あなた宛てのレビューです。画面を開いても依頼は残ります。")
      case .event:
        DeskTitle("予定の準備", size: 18)
        Button("準備を予約…") { store.editSchedule(Automation(botID: "", prompt: item.draftReference + " の資料を準備して")) }
          .mantaButtonStyle(.manta(.secondary))
        DeskNote("変更や出欠の回答はカレンダーで行います。")
      case .mention:
        let excluded = hub.preferences.dismissed.contains(item.id)
        DeskTitle("返信が必要か確認", size: 18)
        DeskNote("この投稿を候補から外しても、Slack の状態やその後のメンションは変わりません。")
        Button(excluded ? "候補に戻す" : "返信不要") { hub.dismiss(item, !excluded) }
          .mantaButtonStyle(.manta(.secondary))
      case .sent:
        if let thread = item.thread {
          let tracked = hub.preferences.watching.contains(thread)
          DeskTitle(tracked ? "追跡中の投稿" : "返事を確認する", size: 18)
          DeskNote("新しい返信を「相手待ち」で確認します。相手への催促は送りません。")
          Button(tracked ? "追跡を解除" : "相手待ちに追加") { hub.track(thread, !tracked) }
            .mantaButtonStyle(.manta(.secondary))
        }
      }
      Hairline()
      DeskTitle("チャットで聞く", size: 17)
      DeskNote("宛先と添える情報を選べます。下書きに加えた段階では送信しません。")
      Button { share = true } label: {
        Label("共有内容を選ぶ", systemImage: "bubble.left")
      }.mantaButtonStyle(.manta(.primary))
      if let last = hub.snapshots[item.connectionID]?.checkedAt {
        DeskNote("前回の確認　" + last.workTimestamp)
      }
    }
    .mantaSheet(isPresented: $share) {
      ShareReference(item: item, event: hub.matching(item).first { $0.kind == .event })
    }
  }
}

struct ShareReference: View {
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @Environment(\.display) private var display
  let item: InboxItem
  let event: InboxItem?
  @State private var chosenDestination: String?
  @State var includeTime = false
  @State var includeLink = false

  private var destination: String { chosenDestination ?? store.mainBotID }

  private var reference: String {
    var text = item.draftReference
    if includeLink, let url = item.url { text += "\n" + url.absoluteString }
    if includeTime, let event {
      text += "\n会議開始　" + event.date.workTimestamp
    }
    return text
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      DeskTitle("チャットに添える情報")
      ChoiceMenu(label: "宛先", selection: Binding(
        get: { destination }, set: { chosenDestination = $0 }
      ), options: store.bots.map { bot in
        .init(bot.id, bot.name, detail: bot.id == store.mainBotID ? "メイン担当" : bot.responsibility)
      })
      let bot = store.library.conversation(destination)
      let account = store.accounts.first { $0.id == bot?.main.accountID && bot?.allowed.contains($0.id) == true }
      DeskNote(account?.label ?? "アカウント未設定")
      if item.kind == .review {
        if item.url != nil { Toggle("PR のリンクを含める", isOn: $includeLink).toggleStyle(SelectionBox()) }
        if let event, !event.allDay {
          Toggle("関連する会議の開始時刻を含める", isOn: $includeTime).toggleStyle(SelectionBox())
        }
      }
      DeskLabel("下書きに加える内容")
      ScrollView {
        Text(verbatim: reference).font(display.ui(14, .medium)).lineSpacing(4)
          .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled).padding(13)
      }.frame(height: 108).background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 9))
      DeskNote(account == nil
        ? "送信するには宛先の Bot に会話用のアカウントを設定してください。"
        : "送信するとこの内容が宛先の会話に残り、表示したアカウントに送られます。")
      HStack {
        Spacer()
        Button("キャンセル", role: .cancel) { dismiss() }.mantaButtonStyle(.manta(.plain))
        Button("下書きに追加") {
          store.appendDraft(reference, to: destination)
          dismiss()
          store.navigate(destination == store.mainBotID ? .chat : .conversation, botID: destination)
        }.mantaButtonStyle(.manta(.primary)).disabled(bot == nil)
      }
    }.padding(26).frame(width: 510).background(Color.mantaSurface)
  }
}
