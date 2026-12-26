import SwiftUI

enum ResourceAction: Identifiable {
  case skill(SharedSkill)
  case server(MCPServer)
  case enable(MCPServer)

  var id: String {
    switch self {
    case .skill(let value): "skill/" + value.id
    case .server(let value): "server/" + value.id
    case .enable(let value): "enable/" + value.id
    }
  }

  var title: String {
    switch self {
    case .skill: "共通スキルに追加"
    case .server: "共通 MCP に追加"
    case .enable: "MCP を有効化"
    }
  }

  var canMove: Bool {
    switch self {
    case .skill(let skill): skill.canMove
    case .server(let server): server.canMove
    case .enable: false
    }
  }
}

struct ResourceTransferSheet: View {
  @Environment(\.display) private var display
  @Environment(\.dismiss) private var dismiss
  let action: ResourceAction
  let source: AgentResources
  let exists: Bool
  let active: Bool
  @State var move = false
  @State private var switchToCommon = false
  @State private var saving = false
  @State private var issue: String?
  let submit: (Bool, Bool) async throws -> Void

  private var enable: Bool {
    if case .enable = action { return true }
    return false
  }
  private var label: String {
    if enable { return "有効にする" }
    if exists { return "元を削除" }
    return move ? "移動する" : "コピーする"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      VStack(alignment: .leading, spacing: 6) {
        Text(exists ? "共通と重複する項目を整理" : action.title).font(display.ui(20, .bold))
        Group {
          switch action {
          case .skill(let skill): Label("/" + skill.name, systemImage: "puzzlepiece.extension")
          case .server(let server), .enable(let server): Label(server.name, systemImage: "cable.connector")
          }
        }.font(display.ui(15, .semibold)).foregroundStyle(display.accent.ink).lineLimit(2)
      }
      Hairline()
      VStack(alignment: .leading, spacing: 10) {
        switch action {
        case .skill(let skill):
          field("移行元", path(skill.source ?? skill.file))
          field("保存先", path(source.shared.appendingPathComponent(skill.name)))
        case .server(let server):
          field("移行元", path(server.file))
          field("保存先", path(source.commonMCP))
          connection(server)
        case .enable(let server):
          field("利用範囲", server.file == source.commonMCP ? "このプロフィールの全エージェント" : source.account?.label ?? "")
          connection(server)
        }
      }
      if enable {
        note("次回の実行から、この接続をエージェントが利用できます。")
      } else {
        if exists {
          note("共通側と内容が一致する場合だけ、元の項目を削除します。")
        } else {
          VStack(spacing: 4) {
            option(false, "コピー", "元の項目を残して共通に追加します。")
            if action.canMove {
              option(true, "移動", "共通に追加した後、元の項目を削除します。")
            } else {
              note("リンクなど、直接移動できない項目はコピーのみ対応しています。")
            }
          }
        }
        if case .server = action {
          note("全プロフィールから参照できます。引数や URL に認証情報がないことを確認してください。")
          if active && (move || exists) {
            note("このプロフィールの全エージェントで共通の接続を有効にします。")
          } else if active {
            Toggle("このプロフィールで共通の接続に切り替える", isOn: $switchToCommon)
              .toggleStyle(MantaSwitch()).font(display.ui(13, .medium))
          }
        }
        if move || exists {
          if case .skill = action {
            note("元のフォルダは Mac のゴミ箱に移ります。", warning: true)
          } else {
            note("元の設定ファイルからこの接続だけを削除します。外部 CLI にも反映されます。", warning: true)
          }
        }
      }
      if let issue { note(issue, warning: true) }
      HStack {
        if saving { ProgressView().controlSize(.small) }
        Spacer()
        Button("キャンセル") { dismiss() }.mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        Button(label) {
          saving = true
          Task {
            defer { saving = false }
            do {
              try await submit(move || exists, switchToCommon)
              dismiss()
            } catch { issue = error.localizedDescription }
          }
        }.mantaButtonStyle(.manta(.primary, width: 112))
          .keyboardShortcut(.defaultAction)
      }.padding(.top, 4)
    }
    .disabled(saving).interactiveDismissDisabled(saving)
    .padding(26).frame(width: 500).background(Color.mantaSurface)
  }

  private func path(_ url: URL) -> String {
    (url.path as NSString).abbreviatingWithTildeInPath
  }

  private func connection(_ server: MCPServer) -> some View {
    field(server.url == nil ? "コマンド" : "接続先", server.detail)
  }

  private func field(_ label: String, _ value: String) -> some View {
    HStack(alignment: .top, spacing: 12) {
      Text(label).foregroundStyle(Color.mantaMuted).frame(width: 66, alignment: .leading)
      ScrollView {
        Text(verbatim: value).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
      }.scrollBounceBehavior(.basedOnSize).frame(maxHeight: 70).fixedSize(horizontal: false, vertical: true)
    }.font(display.ui(13, .medium))
  }

  private func note(_ text: String, warning: Bool = false) -> some View {
    Text(verbatim: text).font(display.ui(13)).foregroundStyle(warning ? Color.mantaWarning : Color.mantaMuted)
      .fixedSize(horizontal: false, vertical: true)
  }

  private func option(_ moving: Bool, _ title: String, _ detail: String) -> some View {
    let selected = moving == move
    return Button { move = moving } label: {
      HStack(spacing: 12) {
        Image(systemName: selected ? "largecircle.fill.circle" : "circle")
          .font(display.ui(16)).foregroundStyle(selected ? display.accent.ink : Color.mantaMuted)
        VStack(alignment: .leading, spacing: 4) {
          Text(title).font(display.ui(14, .semibold))
          note(detail)
        }
        Spacer(minLength: 0)
      }.padding(12).contentShape(Rectangle())
        .background(selected ? display.accent.tint : Color.clear, in: RoundedRectangle(cornerRadius: 10))
    }.mantaButtonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
  }
}
