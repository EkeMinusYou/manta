import SwiftUI

struct WorkRequest: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  @EnvironmentObject private var store: Store
  @State var request = ""
  @State var selected = Set<String>()
  @FocusState private var focused: Bool

  private var account: Account? {
    guard let bot = store.bot else { return nil }
    let id = bot.worker.accountID.isEmpty ? bot.main.accountID : bot.worker.accountID
    return store.accounts.first { $0.id == id && bot.allowed.contains(id) }
  }

  var body: some View {
    let folders = store.projects(for: store.selected)
    let ready = !folders.isEmpty && account != nil
    VStack(alignment: .leading, spacing: 0) {
      HStack {
        Text("ワーカーに依頼").font(display.ui(19, .bold)).fixedSize()
        Spacer()
        Text(account?.label ?? "アカウント未設定").font(display.ui(13))
          .foregroundStyle(Color.mantaMuted).lineLimit(1).truncationMode(.middle)
          .help(account?.label ?? "Bot の設定でアカウントを選んでください。")
      }.frame(minHeight: 30)
      HStack {
        Text("作業先").font(display.ui(15, .bold))
        Spacer()
        Button("Bot の設定") {
          store.workDrafts[store.selected] = request
          store.sheet = nil
          store.openSettings(tab: account == nil ? .basics : .projects)
        }
        .buttonStyle(.manta(.link))
      }.padding(.top, 22)
      if ready {
        ScrollView {
          VStack(spacing: 8) {
            ForEach(folders) { project in
              Toggle(isOn: Binding(
                get: { selected.contains(project.id) },
                set: { on in
                  if on { selected.insert(project.id) } else { selected.remove(project.id) }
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
        .frame(height: CGFloat(min(folders.count, 3)) * 72 - 8).padding(.top, 12)
        Text("選んだ作業先ごとに同じ依頼を送ります。Git では新しい worktree を作り、通常のフォルダでは直接編集します。")
          .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
          .fixedSize(horizontal: false, vertical: true).lineSpacing(3).padding(.top, 12)
        Text("依頼内容").font(display.ui(14, .bold)).padding(.top, 16)
        TextField("依頼する内容を入力", text: $request, axis: .vertical)
          .lineLimit(2...3).textFieldStyle(.plain).focused($focused)
          .padding(.vertical, 10).frame(minHeight: 68, alignment: .topLeading)
          .fieldBorder(focused: focused).padding(.top, 10)
      } else {
        Text(account == nil ? "Bot の設定で利用するアカウントを選んでください。" : "Bot の設定で担当するフォルダを選んでください。")
          .foregroundStyle(Color.mantaMuted).padding(.vertical, 24)
      }
      HStack(spacing: 12) {
        Spacer()
        Button("キャンセル", role: .cancel) {
          store.workDrafts[store.selected] = nil
          dismiss()
        }
          .buttonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        if ready {
          Button(selected.isEmpty ? "依頼する" : "\(selected.count) 件に依頼") {
            if store.requestWork(request, projectIDs: selected) {
              store.workDrafts[store.selected] = nil
              dismiss()
            }
          }
          .buttonStyle(.manta(.primary, width: 132))
          .keyboardShortcut(.return, modifiers: .command)
          .disabled(selected.isEmpty || request.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }.padding(.top, 22)
    }
    .padding(.horizontal, 24).padding(.top, 18).padding(.bottom, 20)
    .frame(width: 500).background(Color.mantaSurface)
    .onAppear {
      if folders.count == 1, let first = folders.first { selected = [first.id] }
      focused = ready
    }
  }
}
