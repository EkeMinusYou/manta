import SwiftUI

struct WorkRequest: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @EnvironmentObject private var store: Store
  @State var request = ""
  @State var selected = Set<String>()
  @State var chosen: String?
  @State private var creatingBot = false
  private var owner: String { chosen ?? store.bot?.id ?? "" }
  @FocusState private var focused: Bool

  private var account: Account? {
    guard let bot = store.bots.first(where: { $0.id == owner }) else { return nil }
    let id = bot.workerChoice.accountID
    return store.accounts.first { $0.id == id && bot.allowed.contains(id) }
  }

  var body: some View {
    let folders = store.projects(for: owner)
    let ready = account != nil
    let taskFolderID = Project.taskFolder.id
    let chooseOwner = store.page != .conversation && store.page != .profile
    let maxRows = chooseOwner ? 2 : 3
    let rowCount = folders.count + 1
    let listHeight = CGFloat(min(rowCount, maxRows)) * 72 - 8 + (rowCount > maxRows ? 17 : 0)
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        Text("ワーカーに依頼").font(display.ui(19, .bold)).fixedSize()
        Spacer()
        Text(account?.label ?? "アカウント未設定").font(display.ui(13))
          .foregroundStyle(Color.mantaMuted).lineLimit(1).truncationMode(.middle)
          .help(account?.label ?? "Bot の設定でアカウントを選んでください。")
      }.frame(minHeight: 30)
      if chooseOwner {
        ChoiceMenu(label: "担当する Bot", selection: Binding(get: { owner }, set: { id in
          chosen = id
          let projects = store.projects(for: id)
          selected = projects.isEmpty ? [taskFolderID] : []
        }), options: [.init("", "担当を選択")] + store.bots.map {
          .init($0.id, $0.name, detail: $0.responsibility)
        }).padding(.top, 18)
      }
      HStack {
        Text("作業先").font(display.ui(15, .bold))
        Spacer()
        Button("Bot の設定") {
          store.workDrafts[store.selected] = request
          store.sheet = nil
          store.openSettings(tab: account == nil ? .basics : .projects)
          if !owner.isEmpty { store.settingsBotID = owner }
        }
        .mantaButtonStyle(.manta(.link))
      }.padding(.top, 22)
      if ready {
        ScrollView {
          VStack(spacing: 8) {
            Toggle(isOn: Binding(
              get: { selected.contains(taskFolderID) },
              set: { selected = $0 ? [taskFolderID] : [] }
            )) {
              VStack(alignment: .leading, spacing: 3) {
                Text("専用フォルダ").font(display.ui(14, .semibold))
                Text("登録プロジェクトを使わない調査や資料作成")
                  .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
              }.frame(maxWidth: .infinity, alignment: .leading)
            }.toggleStyle(SelectionBox())
            ForEach(folders) { project in
              Toggle(isOn: Binding(
                get: { selected.contains(project.id) },
                set: { on in
                  if on {
                    selected.remove(taskFolderID)
                    selected.insert(project.id)
                  } else { selected.remove(project.id) }
                }
              )) {
                VStack(alignment: .leading, spacing: 3) {
                  Text(project.name).font(display.ui(14, .semibold))
                  Text(project.path).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
                }.lineLimit(1).truncationMode(.middle)
                  .frame(maxWidth: .infinity, alignment: .leading)
              }
              .toggleStyle(SelectionBox()).help(project.path)
            }
          }
        }
        .frame(height: listHeight).padding(.top, 12)
        Text(selected.contains(taskFolderID) || folders.isEmpty
             ? "依頼ごとに空のフォルダを作り、追加指示でも同じ場所を使います。Git の worktree は作りません。"
             : "選んだ作業先ごとに同じ依頼を送ります。Git では新しい worktree を作り、通常のフォルダでは直接編集します。")
          .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
          .fixedSize(horizontal: false, vertical: true).lineSpacing(3).padding(.top, 12)
        Text("依頼内容").font(display.ui(14, .bold)).padding(.top, 16)
        TextField("依頼する内容を入力", text: $request, axis: .vertical)
          .lineLimit(2...3).textFieldStyle(.plain).focused($focused)
          .padding(.vertical, 10).frame(minHeight: 68, alignment: .topLeading)
          .fieldBorder(focused: focused).padding(.top, 10)
      } else if store.bots.isEmpty {
        Button("Bot を作成") { creatingBot = true }.mantaButtonStyle(.manta(.secondary)).padding(.vertical, 20)
      } else {
        Text(owner.isEmpty ? "担当を選ぶと作業先を確認できます。" : "Bot の設定で利用するアカウントを選んでください。")
          .foregroundStyle(Color.mantaMuted).padding(.vertical, 24)
      }
      HStack(spacing: 12) {
        Spacer()
        Button("キャンセル", role: .cancel) {
          store.workDrafts[store.selected] = nil
          dismiss()
        }
          .mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        if ready {
          Button(selected.count > 1 ? "\(selected.count) 件に依頼" : "依頼する") {
            if store.requestWork(request, projectIDs: selected, for: owner) {
              store.workDrafts[store.selected] = nil
              dismiss()
            }
          }
          .mantaButtonStyle(.manta(.primary, width: 132))
          .keyboardShortcut(.return, modifiers: .command)
          .disabled(selected.isEmpty || request.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }.padding(.top, 22)
    }
    .padding(.horizontal, 24).padding(.top, 18).padding(.bottom, 20)
    .frame(width: 500).background(Color.mantaSurface)
    .mantaSheet(isPresented: $creatingBot) {
      NewBotView { bot in
        chosen = bot.id
        creatingBot = false
      }.presentationSizing(.fitted)
    }
    .onAppear {
      if selected.isEmpty && folders.isEmpty { selected = [Project.taskFolder.id] }
      focused = ready && request.isEmpty
    }
  }
}
