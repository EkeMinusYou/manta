import SwiftUI
import UniformTypeIdentifiers

struct ConversationComposer: View {
  @Environment(\.display) private var display
  @Environment(\.conversationLayout) private var layout
  @EnvironmentObject private var store: Store
  @State private var choosing = false
  @State private var importing = false
  @FocusState private var focused: Bool
  let bot: Bot

  private var destinations: [Project] {
    store.projects.filter { store.selectedProjects.contains($0.id) }
  }
  private var workerAccount: String {
    let id = bot.worker.accountID.isEmpty ? bot.main.accountID : bot.worker.accountID
    return store.accounts.first { $0.id == id }?.label ?? "未設定"
  }
  private var maySend: Bool {
    (!store.busy || !destinations.isEmpty)
      && !store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  var body: some View {
    let compact = layout.compactHeight
    VStack(alignment: .leading, spacing: compact ? 6 : 10) {
      if !destinations.isEmpty {
        ScrollView(.horizontal) {
          HStack {
            ForEach(destinations) { project in
              Button {
                store.selectedProjects.remove(project.id)
              } label: {
                HStack(spacing: 6) {
                  Image(systemName: "folder")
                  Text(project.name).lineLimit(1).truncationMode(.middle).frame(maxWidth: 200)
                  Image(systemName: "xmark").font(.caption)
                }.padding(.vertical, 6).padding(.horizontal, 9)
                  .background(display.accent.tint, in: RoundedRectangle(cornerRadius: 7))
              }
              .buttonStyle(.plain).help(project.path + " を依頼先から外す")
              .accessibilityLabel(project.name + "を依頼先から外す")
            }
          }
        }
        Text("ワーカー \(destinations.count) 件  ·  \(workerAccount)")
          .font(display.ui(12, .medium)).foregroundStyle(display.accent.ink)
          .lineLimit(1).truncationMode(.middle)
      }
      let hint = destinations.isEmpty ? "\(bot.name)にメッセージ" : "選んだ作業先への依頼を入力"
      TextField(
        hint, text: $store.draft,
        prompt: Text(hint).foregroundStyle(Color.mantaMuted), axis: .vertical
      )
      .textFieldStyle(.plain).font(display.chatFont).foregroundStyle(display.textColor)
      .lineLimit(1...(store.focusedApproval == nil ? 5 : 2)).focused($focused)
      .frame(minHeight: 28, alignment: .topLeading).padding(.horizontal, 4)
      .accessibilityLabel(destinations.isEmpty ? "\(bot.name)にメッセージ" : "ワーカーへの依頼")
      .onAppear { focused = store.draft.isEmpty }
      .onChange(of: bot.id) { focused = store.draft.isEmpty }
      HStack(spacing: 10) {
        Button {
          choosing = true
        } label: {
          HStack(spacing: 7) {
            Image(systemName: "folder")
            Text(destinations.isEmpty ? "作業先を選ぶ" : "作業先を変更")
            Image(systemName: "chevron.down").font(.caption)
          }
        }.buttonStyle(PanelButton(selected: !destinations.isEmpty))
          .popover(isPresented: $choosing, arrowEdge: .bottom) {
            ProjectChooser {
              choosing = false
              importing = true
            } done: {
              choosing = false
              focused = true
            }
          }
        Spacer(minLength: 4)
        if store.busy {
          Button {
            store.stop()
          } label: {
            Label("応答を中断", systemImage: "stop.fill")
          }
          .buttonStyle(.borderless).foregroundStyle(Color.mantaWarning)
        }
        if !store.busy || !destinations.isEmpty {
          Text(destinations.isEmpty ? "⌘ ↵  送信" : "⌘ ↵  依頼")
            .font(display.ui(13, .medium)).foregroundStyle(Color.mantaMuted)
            .lineLimit(1).padding(.trailing, 12)
            .accessibilityHidden(true)
          Button {
            store.send()
            focused = true
          } label: {
            Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold))
              .foregroundStyle(.white).frame(width: 36, height: 36)
              .background(display.accent.solid.opacity(maySend ? 1 : 0.7), in: Circle())
          }
          .buttonStyle(.plain).keyboardShortcut(.return, modifiers: .command)
          .disabled(!maySend)
          .accessibilityLabel(destinations.isEmpty ? "送信" : "ワーカーに依頼")
          .help("⌘Return で送信")
        }
      }
    }
    .padding(.horizontal, 16).padding(.vertical, compact ? 10 : 15)
    .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 17))
    .overlay {
      RoundedRectangle(cornerRadius: 17)
        .strokeBorder(focused ? display.accent.ink.opacity(0.65) : Color.mantaMuted.opacity(0.40))
    }
    .padding(.horizontal, store.focusedApproval == nil ? 32 : 28)
    .padding(.bottom, compact ? 10 : store.focusedApproval == nil ? 12 : 18)
    .frame(maxWidth: layout.columnWidth)
    .fileImporter(
      isPresented: $importing, allowedContentTypes: [.folder], allowsMultipleSelection: true
    ) { result in
      do {
        for url in try result.get() {
          if store.addProject(url) {
            store.selectedProjects.insert(url.resolvingSymlinksInPath().standardizedFileURL.path)
          }
        }
        focused = true
      } catch { store.error = error.localizedDescription }
    }
  }

}

struct ProjectChooser: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  let add: () -> Void
  let done: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text("ワーカーの作業先").font(display.ui(17, .bold))
      Text("選んだフォルダごとに同じ依頼を送ります。\nGit では新しい worktree、それ以外は元のフォルダで作業します。")
        .font(display.ui(13)).lineSpacing(4).foregroundStyle(Color.mantaMuted).fixedSize(
          horizontal: false, vertical: true)
      if !store.projects.isEmpty {
        ScrollView {
          VStack(alignment: .leading, spacing: 0) {
            ForEach(store.projects) { project in
              Toggle(
                isOn: Binding(
                  get: { store.selectedProjects.contains(project.id) },
                  set: { selected in
                    if selected {
                      store.selectedProjects.insert(project.id)
                    } else {
                      store.selectedProjects.remove(project.id)
                    }
                  }
                )
              ) {
                VStack(alignment: .leading, spacing: 3) {
                  Text(project.name).font(display.ui(14, .semibold))
                    .lineLimit(1).truncationMode(.middle)
                  Text(project.path).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
                    .lineLimit(1).truncationMode(.middle).help(project.path)
                }.frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
              }.toggleStyle(SelectionBox()).help(project.path)
            }
          }.padding(.horizontal, 3)
        }.frame(height: min(CGFloat(store.projects.count) * 52, 208))
      }
      Button(action: add) {
        Label("フォルダを追加…", systemImage: "folder.badge.plus")
      }.buttonStyle(.manta(.link))
      Hairline()
      HStack {
        Button("選択を解除") { store.selectedProjects = [] }
          .buttonStyle(.manta(.plain)).disabled(store.selectedProjects.isEmpty)
        Spacer()
        Button("完了", action: done).buttonStyle(.manta(.primary, width: 86)).keyboardShortcut(
          .defaultAction)
      }
    }.padding(.horizontal, 20).padding(.top, 18).padding(.bottom, 17)
      .frame(width: 360).background(Color.mantaSurface)
  }
}
