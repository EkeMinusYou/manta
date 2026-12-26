import SwiftUI

struct BotRequest: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @EnvironmentObject private var store: Store
  @State var request = ""
  @State var selected = Set<String>()
  @State private var adding = false
  @FocusState private var focused: Bool

  var body: some View {
    let team = store.bots.filter { $0.id != store.mainBotID }
    let targets = store.specialists.filter { selected.contains($0.id) }
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        Text("新規タスク · 複数の担当").font(display.ui(19, .bold)).fixedSize()
        Spacer()
        Text("\(store.mainBot?.name ?? "") から").lineLimit(1)
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      }.frame(minHeight: 30)
      Text("担当ごとに同じ依頼文を送り、結果をこのチャットにまとめます。")
        .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
        .fixedSize(horizontal: false, vertical: true).padding(.top, 12)
      HStack {
        Text("担当する Bot").font(display.ui(15, .bold))
        Spacer()
        if !team.isEmpty {
          Text("複数選択可").font(display.ui(12)).foregroundStyle(Color.mantaMuted)
        }
      }.padding(.top, 22)
      if team.isEmpty {
        VStack(alignment: .leading, spacing: 12) {
          Text("開発や調査を担当する Bot を追加できます。")
            .font(display.ui(14)).foregroundStyle(Color.mantaMuted)
          Button("Bot を追加") { adding = true }.mantaButtonStyle(.manta(.secondary))
        }.padding(.vertical, 16)
      } else {
        ScrollView {
          VStack(spacing: 8) {
            ForEach(team) { bot in
              if let account = store.accounts.first(where: {
                $0.id == bot.main.accountID && bot.allowed.contains($0.id)
              }) {
                targetRow(bot, account: account)
              } else {
                HStack {
                  Text(verbatim: bot.name).font(display.ui(14, .semibold)).lineLimit(1)
                  Spacer(minLength: 12)
                  Button("アカウントを設定") {
                    store.delegationDrafts[store.mainBotID] = request
                    store.sheet = nil
                    store.openSettings()
                    store.settingsBotID = bot.id
                  }.mantaButtonStyle(.manta(.link))
                }.frame(height: 64).padding(.horizontal, 16)
                  .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 10))
              }
            }
          }
        }
        .frame(height: CGFloat(min(team.count, 3)) * 72 - 8 + (team.count > 3 ? 12 : 0))
        .padding(.top, 12)
      }
      Text("依頼内容").font(display.ui(14, .bold)).padding(.top, 18)
      TextField("選んだ Bot に渡す内容だけを入力", text: $request, axis: .vertical)
        .lineLimit(2...4).textFieldStyle(.plain).focused($focused)
        .padding(.vertical, 10).frame(minHeight: 68, alignment: .topLeading)
        .fieldBorder(focused: focused).padding(.top, 10)
      HStack(spacing: 14) {
        Spacer()
        Button("キャンセル", role: .cancel) {
          store.delegationDrafts[store.mainBotID] = nil
          dismiss()
        }.mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        Button(targets.isEmpty ? "依頼する" : "\(targets.count) 件に依頼") {
          if store.requestDelegation(to: targets, task: request) {
            store.delegationDrafts[store.mainBotID] = nil
            if store.draft == request && store.reply == nil { store.draft = "" }
            dismiss()
          }
        }.mantaButtonStyle(.manta(.primary, width: 132))
          .keyboardShortcut(.return, modifiers: .command)
          .disabled(targets.isEmpty || targets.count != selected.count ||
                    request.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }.padding(.top, 20)
    }
    .padding(.horizontal, 24).padding(.top, 18).padding(.bottom, 20)
    .frame(width: 532).background(Color.mantaSurface)
    .mantaSheet(isPresented: $adding) {
      NewBotView { bot in
        if !bot.main.accountID.isEmpty { selected.insert(bot.id) }
        adding = false
      }.presentationSizing(.fitted)
    }
    .onAppear { focused = !team.isEmpty && request.isEmpty }
  }

  private func targetRow(_ bot: Bot, account: Account) -> some View {
    let details = [bot.responsibility, account.label, bot.main.model,
                   bot.main.mode.isEmpty ? "標準権限" : bot.main.mode]
      .filter { !$0.isEmpty }.joined(separator: "  /  ")
    return Toggle(isOn: Binding(
      get: { selected.contains(bot.id) },
      set: { if $0 { selected.insert(bot.id) } else { selected.remove(bot.id) } }
    )) {
      VStack(alignment: .leading, spacing: 4) {
        Text(verbatim: bot.name).font(display.ui(14, .semibold))
        Text(verbatim: details).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
      }.lineLimit(1).truncationMode(.middle).frame(maxWidth: .infinity, alignment: .leading)
    }.toggleStyle(SelectionBox()).help(details)
  }
}
