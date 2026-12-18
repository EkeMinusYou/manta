import SwiftUI
import UniformTypeIdentifiers

struct ConversationComposer: View {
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
    VStack(alignment: .leading, spacing: 12) {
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
                  .background(Color.mantaTint, in: RoundedRectangle(cornerRadius: 7))
              }
              .buttonStyle(.plain).help(project.path + " を依頼先から外す")
              .accessibilityLabel(project.name + "を依頼先から外す")
            }
          }
        }
        Text("ワーカー \(destinations.count) 件  ·  \(workerAccount)")
          .font(.system(size: 12, weight: .medium)).foregroundStyle(Color.mantaAccent)
          .lineLimit(1).truncationMode(.middle)
      }
      TextField(
        destinations.isEmpty ? "\(bot.name)にメッセージ" : "選んだ作業先への依頼を入力", text: $store.draft,
        axis: .vertical
      )
      .textFieldStyle(.plain).font(.system(size: 15))
      .lineLimit(2...5).focused($focused)
      .accessibilityLabel(destinations.isEmpty ? "\(bot.name)にメッセージ" : "ワーカーへの依頼")
      .onAppear { focused = true }
      .onChange(of: bot.id) { focused = true }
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
          .popover(isPresented: $choosing, arrowEdge: .bottom) { picker }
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
          Button {
            store.send()
            focused = true
          } label: {
            HStack(spacing: 10) {
              Text(destinations.isEmpty ? "⌘ ↵  送信" : "⌘ ↵  依頼")
                .font(.system(size: 12, weight: .medium)).foregroundStyle(Color.mantaMuted)
              Image(systemName: "arrow.up").font(.system(size: 16, weight: .semibold))
                .foregroundStyle(.white).frame(width: 35, height: 35)
                .background(Color.mantaSolid.opacity(maySend ? 1 : 0.55), in: Circle())
            }.contentShape(Rectangle())
          }
          .buttonStyle(.plain).keyboardShortcut(.return, modifiers: .command)
          .disabled(!maySend)
          .accessibilityLabel(destinations.isEmpty ? "送信" : "ワーカーに依頼")
          .help("⌘Return で送信")
        }
      }
    }
    .padding(15)
    .background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 17))
    .overlay {
      RoundedRectangle(cornerRadius: 17)
        .strokeBorder(focused ? Color.mantaAccent.opacity(0.65) : Color.mantaMuted.opacity(0.40))
    }
    .padding(.horizontal, 22).padding(.bottom, 20).frame(maxWidth: 820)
    .fileImporter(
      isPresented: $importing, allowedContentTypes: [.folder], allowsMultipleSelection: true
    ) { result in
      do {
        for url in try result.get() {
          store.addProject(url)
          store.selectedProjects.insert(url.resolvingSymlinksInPath().standardizedFileURL.path)
        }
        focused = true
      } catch { store.error = error.localizedDescription }
    }
  }

  private var picker: some View {
    VStack(alignment: .leading, spacing: 13) {
      Text("ワーカーの作業先").font(.headline)
      Text("選んだフォルダごとに同じ依頼を送ります。Git では新しい worktree、それ以外は元のフォルダで作業します。")
        .font(.callout).foregroundStyle(Color.mantaMuted).fixedSize(
          horizontal: false, vertical: true)
      if !store.projects.isEmpty {
        ScrollView {
          VStack(alignment: .leading, spacing: 12) {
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
                  Text(project.name).font(.body.weight(.medium))
                  Text(project.path).font(.caption).foregroundStyle(Color.mantaMuted)
                    .lineLimit(1).truncationMode(.middle).help(project.path)
                }
              }.toggleStyle(.checkbox).frame(maxWidth: .infinity, alignment: .leading)
            }
          }.padding(3)
        }.frame(height: min(CGFloat(store.projects.count) * 54, 220))
      }
      Button {
        choosing = false
        importing = true
      } label: {
        Label("フォルダを追加…", systemImage: "folder.badge.plus")
      }.buttonStyle(.borderless)
      Hairline()
      HStack {
        Button("選択を解除") { store.selectedProjects = [] }.disabled(destinations.isEmpty)
        Spacer()
        Button("完了") {
          choosing = false
          focused = true
        }.keyboardShortcut(.defaultAction)
      }
    }.padding(17).frame(width: 340)
  }
}
