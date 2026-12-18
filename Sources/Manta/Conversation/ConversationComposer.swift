import SwiftUI

@MainActor
struct ConversationComposer: View {
  @EnvironmentObject private var store: Store
  @State private var choosingProjects = false
  let bot: Bot

  private var maySend: Bool {
    !store.busy && !store.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 9) {
      TextField("\(bot.name)にメッセージ", text: $store.draft, axis: .vertical)
        .textFieldStyle(.plain)
        .lineLimit(2...6)
        .accessibilityLabel("\(bot.name)にメッセージ")
      HStack {
        Button {
          choosingProjects.toggle()
        } label: {
          Label(projectTitle, systemImage: "folder")
        }
        .buttonStyle(.borderless)
        .popover(isPresented: $choosingProjects, arrowEdge: .bottom) {
          projectPicker
        }
        Spacer(minLength: 8)
        if store.busy {
          Button {
            store.stop()
          } label: {
            Image(systemName: "stop.fill")
          }
          .buttonStyle(ComposerActionStyle())
          .help("応答を中断")
          .accessibilityLabel("応答を中断")
        } else {
          Button {
            store.send()
          } label: {
            Image(systemName: "arrow.up")
          }
          .buttonStyle(ComposerActionStyle())
          .keyboardShortcut(.return, modifiers: .command)
          .disabled(!maySend)
          .help(store.selectedProjects.isEmpty ? "送信（⌘↩）" : "選択したプロジェクトに依頼（⌘↩）")
          .accessibilityLabel(store.selectedProjects.isEmpty ? "送信" : "ワーカーに依頼")
        }
      }
      if !store.selectedProjects.isEmpty {
        Text("選んだプロジェクトごとにワーカーを起動します。")
          .font(.caption)
          .foregroundStyle(.secondary)
      }
    }
    .padding(.horizontal, 13)
    .padding(.vertical, 11)
    .background {
      RoundedRectangle(cornerRadius: 15)
        .strokeBorder(Color(nsColor: .separatorColor), lineWidth: 1)
    }
    .padding(.horizontal, 24)
    .padding(.bottom, 22)
    .frame(maxWidth: 790)
    .frame(maxWidth: .infinity)
  }

  private var projectTitle: String {
    let count = store.selectedProjects.count
    return count == 0 ? "プロジェクト" : "\(count) 件のプロジェクト"
  }

  private var projectPicker: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text("作業を依頼するプロジェクト").font(.headline)
      if store.projects.isEmpty {
        Text("設定からプロジェクトを登録できます。")
          .font(.callout).foregroundStyle(.secondary)
        Button("設定を開く") {
          choosingProjects = false
          store.settingsOpen = true
        }
      } else {
        ScrollView {
          VStack(alignment: .leading, spacing: 10) {
            ForEach(store.projects) { project in
              Toggle(
                isOn: Binding(
                  get: { store.selectedProjects.contains(project.path) },
                  set: { included in
                    if included {
                      store.selectedProjects.insert(project.path)
                    } else {
                      store.selectedProjects.remove(project.path)
                    }
                  }
                )
              ) {
                VStack(alignment: .leading, spacing: 3) {
                  Text(project.name)
                  Text(project.path)
                    .font(.caption).foregroundStyle(.secondary)
                    .lineLimit(1).truncationMode(.middle)
                }
              }
              .toggleStyle(.checkbox)
            }
          }
        }
        .frame(maxHeight: 210)
        Button("選択を解除") { store.selectedProjects.removeAll() }
          .disabled(store.selectedProjects.isEmpty)
      }
    }
    .padding(14)
    .frame(width: 300, alignment: .leading)
  }
}

private struct ComposerActionStyle: ButtonStyle {
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 15, weight: .semibold))
      .foregroundStyle(.white)
      .frame(width: 33, height: 33)
      .background(
        Color.mantaAccent.opacity(enabled ? (configuration.isPressed ? 0.75 : 1) : 0.45),
        in: Circle()
      )
  }
}
