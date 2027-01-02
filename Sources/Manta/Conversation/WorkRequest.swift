import SwiftUI

struct WorkRequest: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @EnvironmentObject private var store: Store
  @State var request = ""
  @State var selected = Set<String>()
  @State var chosen: String?
  @State private var continuous = false
  @State private var override: Choice?
  @State private var creatingBot = false
  private var owner: String { chosen ?? store.bot?.id ?? store.mainBotID }
  @FocusState private var focused: Bool

  private var account: Account? {
    guard let bot = store.bots.first(where: { $0.id == owner }) else { return nil }
    let id = (continuous ? bot.main : override ?? bot.workerChoice).accountID
    return store.accounts.first { $0.id == id && bot.allowed.contains(id) }
  }

  var body: some View {
    let folders = store.projects(for: owner)
    let ready = account != nil
    let taskFolderID = Project.taskFolder.id
    let chooseOwner = store.page != .conversation && store.page != .profile
    let maxRows = 2
    let rowCount = folders.count + 1
    let listHeight = CGFloat(min(rowCount, maxRows)) * 72 - 8 + (rowCount > maxRows ? 17 : 0)
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        Text("新規タスク").font(display.ui(19, .bold)).fixedSize()
        Spacer()
        if !continuous, let bot = store.library.conversation(owner), account != nil {
          AgentPicker(bot: bot, role: .task, current: override ?? bot.workerChoice,
                      automaticTask: override == nil && bot.automaticWorker) {
            override = $0.accountID.isEmpty ? nil : $0
          }
        } else {
          Text(account?.label ?? "アカウント未設定").font(display.ui(13))
            .foregroundStyle(Color.mantaMuted).lineLimit(1).truncationMode(.middle)
            .help(account?.label ?? "Bot の設定でアカウントを選んでください。")
        }
      }.frame(minHeight: 30)
      HStack {
        Segments(label: "実行方法", selection: $continuous, items: [(false, "通常"), (true, "達成まで継続")])
          .frame(width: 230)
        Spacer()
        if store.page == .chat && !continuous {
          Button("複数の Bot を選ぶ") {
            store.delegationDrafts[store.mainBotID] = request
            store.sheet = .delegate
          }.mantaButtonStyle(.manta(.link))
        }
      }.padding(.top, 12)
      if chooseOwner {
        ChoiceMenu(label: "担当する Bot", selection: Binding(get: { owner }, set: { id in
          override = nil
          chosen = id
          selected = [taskFolderID]
        }), options: [.init("", "担当を選択")] + store.bots.map {
          .init($0.id, $0.name, detail: $0.responsibility)
        }).padding(.top, 18)
      }
      HStack {
        Text("プロジェクト").font(display.ui(15, .bold))
        Spacer()
        Button("Bot の設定") {
          store.workDrafts[store.selected] = request
          store.sheet = nil
          store.openSettings(tab: account == nil ? .basics : .projects)
          if !owner.isEmpty { store.settingsBotID = owner }
        }
        .mantaButtonStyle(.manta(.link))
      }.padding(.top, 12)
      if ready {
        ScrollView {
          VStack(spacing: 8) {
            Toggle(isOn: Binding(
              get: { selected.contains(taskFolderID) },
              set: { selected = $0 ? [taskFolderID] : [] }
            )) {
              VStack(alignment: .leading, spacing: 3) {
                Text("プロジェクトなし").font(display.ui(14, .semibold))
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
        Text(continuous ? "担当 Bot が完了条件を確認します。プロジェクトでの作業は開始前に確認できます。" : selected.contains(taskFolderID) || folders.isEmpty
             ? "依頼ごとに空のフォルダを作り、追加指示でも同じ場所を使います。Git の worktree は作りません。"
             : "選んだプロジェクトごとに同じ依頼を送ります。Git では新しい worktree を作り、通常のフォルダでは直接編集します。")
          .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
          .fixedSize(horizontal: false, vertical: true).lineSpacing(3).padding(.top, 12)
        Text(continuous ? "目標と完了条件" : "タスクの内容").font(display.ui(14, .bold)).padding(.top, 16)
        TextField("依頼する内容を入力", text: $request, axis: .vertical)
          .lineLimit(2...3).textFieldStyle(.plain).focused($focused)
          .padding(.vertical, 10).frame(minHeight: 68, alignment: .topLeading)
          .fieldBorder(focused: focused).padding(.top, 10)
      } else if store.bots.isEmpty {
        Button("Bot を作成") { creatingBot = true }.mantaButtonStyle(.manta(.secondary)).padding(.vertical, 20)
      } else {
        Text(owner.isEmpty ? "担当を選ぶとプロジェクトを確認できます。" : "Bot の設定で利用するアカウントを選んでください。")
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
          Button(!continuous && override == nil && store.library.conversation(owner)?.automaticWorker == true
                 && (store.library.conversation(owner)?.allowed.count ?? 0) > 1 ? "選定を依頼" : "タスク開始") {
            let started: Bool
            if continuous, let bot = store.library.conversation(owner) {
              started = store.attempt {
                let targets = folders.filter { selected.contains($0.id) }
                guard selected == [taskFolderID] || Set(targets.map(\.id)) == selected else {
                  throw MantaError("プロジェクトを選び直してください。")
                }
                try store.startGoal(request, bot: bot, projects: selected == [taskFolderID] ? [.taskFolder] : targets)
              }
            } else {
              started = store.requestWork(request, projectIDs: selected, for: owner, worker: override)
            }
            if started {
              if store.draft == request && store.reply == nil { store.draft = "" }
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
      if selected.isEmpty { selected = [Project.taskFolder.id] }
      focused = ready && request.isEmpty
    }
  }
}
