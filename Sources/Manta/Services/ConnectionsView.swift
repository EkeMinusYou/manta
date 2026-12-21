import SwiftUI

struct ConnectionsView: View {
  @EnvironmentObject private var hub: ServiceHub
  @Environment(\.display) private var display
  @State private var editing: ServiceConnection?
  @State private var removal: ServiceConnection?

  var body: some View {
    DeskScroll {
      DeskTitle("この Mac で確認する範囲")
      DeskNote("接続したサービスから、指定した範囲の情報を読み取ります。チャットに添える情報は送信前に選べます。")
      if let error = hub.error { DeskNote(error, warning: true) }
      ForEach(ServiceKind.allCases) { kind in
        VStack(alignment: .leading, spacing: 9) {
          HStack {
            Label(kind.rawValue, systemImage: kind.icon).font(display.ui(17, .semibold))
            Spacer()
            Button {
              editing = .draft(for: kind)
            } label: {
              Label("接続を追加", systemImage: "plus")
            }.buttonStyle(.manta(.link))
          }
          let connections = hub.connections(for: [kind])
          if connections.isEmpty { DeskNote(kind.explanation) }
          ForEach(connections) { connection in row(connection) }
          Hairline().padding(.top, 12)
        }
      }
      Label("外部サービスへの送信や承認、予定の変更は行いません。", systemImage: "lock")
        .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
    }
    .sheet(item: $editing) { connection in
      ConnectionEditor(value: connection).environmentObject(hub)
    }
    .alert("接続を解除しますか？", isPresented: Binding(
      get: { removal != nil }, set: { if !$0 { removal = nil } }
    ), presenting: removal) { item in
      Button("解除", role: .destructive) {
        do { try hub.disconnect(item) } catch { hub.error = error.localizedDescription }
      }
      Button("キャンセル", role: .cancel) {}
    } message: { _ in
      Text("この Mac の連携設定と追跡を削除します。送信済みのチャットと外部サービスのデータは残ります。")
    }
  }

  private func row(_ connection: ServiceConnection) -> some View {
    let state = hub.snapshots[connection.id]
    return VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 12) {
        Text(connection.name).font(display.ui(15, .semibold))
        if hub.loading.contains(connection.id) { ProgressView().controlSize(.small) }
        else if let time = state?.checkedAt {
          Text(time, format: .dateTime.month().day().hour().minute())
            .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
        }
        Spacer(minLength: 0)
        Button("編集") { editing = connection }.buttonStyle(.manta(.link))
        Button("解除…") { removal = connection }.buttonStyle(.manta(.plain))
      }
      let account = state?.account == connection.name ? "" : state?.account ?? ""
      let info = [account, connection.server, connection.scopeSummary]
      DeskNote(info.filter { !$0.isEmpty }.joined(separator: " · "))
      if let warning = state?.warning {
        DeskNote(warning, warning: true)
      } else if state == nil {
        DeskNote("未確認")
      }
    }.padding(.horizontal, 14).padding(.vertical, 10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Color.mantaInspector, in: RoundedRectangle(cornerRadius: 10))
  }
}

extension ServiceKind {
  var explanation: String {
    switch self {
    case .github: "自分に直接届いたレビュー依頼を確認します。"
    case .gitea: "指定したリポジトリで自分宛てに届いたレビュー依頼を確認します。"
    case .calendar: "今日から7日分の予定を表示します。辞退・取り消しは除きます。"
    case .slack: "直近7日間の投稿とその返信から、未返信のメンションと返事待ちの投稿を確認します。"
    }
  }

  var loginHint: String {
    switch self {
    case .github: "本人の情報と対象のプルリクエストを読み取れる GitHub トークン"
    case .gitea: "本人、対象のリポジトリと PR を読み取れる Gitea トークン"
    case .calendar: "予定の読み取り権限を持つアクセストークン、または更新用 OAuth JSON"
    case .slack: "指定したチャンネルの履歴を読めるユーザートークン（xoxp）"
    }
  }
}

struct ConnectionEditor: View {
  @Environment(\.dismiss) private var dismiss
  @EnvironmentObject private var hub: ServiceHub
  @Environment(\.display) private var display
  @State var value: ServiceConnection
  @State private var token = ""
  @State private var problem: String?

  private var existing: Bool { hub.connections.contains { $0.id == value.id } }

  var body: some View {
    VStack(alignment: .leading, spacing: value.kind == .github ? 12 : 15) {
      DeskTitle(value.kind.rawValue + " の接続")
      DeskNote(value.kind.explanation)
      SettingsLine(title: "接続の表示名") {
        TextField("例　開発チーム", text: $value.name).modifier(MantaField())
      }
      if value.kind == .gitea {
        SettingsLine(title: "サーバー") {
          TextField("https://git.example.org", text: $value.server).modifier(MantaField())
            .disabled(existing)
        }
      }
      if value.kind == .github {
        SettingsLine(title: "確認範囲") {
          Segments(label: "確認範囲", selection: Binding(
            get: { value.searchesGitHubAccount },
            set: { value.allGitHubRepositories = $0; problem = nil }
          ), items: [(true, "アカウント全体"), (false, "個別に指定")])
        }
      }
      if value.searchesGitHubAccount {
        DeskNote("トークンで検索できるすべてのリポジトリが対象です。")
      } else {
        SettingsLine(title: value.kind.scopeLabel) {
          TextField(value.kind.example, text: Binding(
            get: { value.scopes.joined(separator: ",") },
            set: { value.scopes = $0.replacingOccurrences(of: "、", with: ",").components(separatedBy: ",") }
          )).modifier(MantaField()).accessibilityLabel(value.kind.scopeLabel)
        }
        DeskNote(existing && value.kind == .slack ? "対象から外したチャンネルの追跡も解除されます。" : "複数ある場合はカンマで区切ります。")
      }
      Hairline()
      DeskNote(value.kind.loginHint)
      SecureField(existing && hub.hasLogin(value) ? "変更する場合だけ入力" : "認証情報を入力", text: $token)
        .modifier(MantaField()).accessibilityLabel("認証情報")
      Toggle("次回も使うためにキーチェーンに保存", isOn: $value.keepLogin)
        .toggleStyle(MantaSwitch())
      if let problem {
        DeskNote(problem, warning: true)
      } else {
        DeskNote(value.keepLogin ? "読み取れない場合は接続を止めます。" : "認証情報は今回の起動中だけ保持します。")
      }
      HStack(spacing: 12) {
        Spacer()
        Button("キャンセル", role: .cancel) { dismiss() }
          .buttonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        Button("保存して確認") {
          do {
            let saved = try hub.configure(value, token: token)
            hub.refresh(saved.id)
            token = ""
            dismiss()
          } catch { problem = error.localizedDescription }
        }.buttonStyle(.manta(.primary)).keyboardShortcut("s")
      }
    }
    .padding(26).frame(width: 560).background(Color.mantaSurface)
  }
}

struct ServiceWarnings: View {
  @EnvironmentObject private var hub: ServiceHub
  @EnvironmentObject private var store: Store
  let kinds: Set<ServiceKind>

  var body: some View {
    let connections = hub.connections(for: kinds)
    if let error = hub.error { DeskNote(error, warning: true) }
    ForEach(connections) { connection in
      if let warning = hub.snapshots[connection.id]?.warning {
        VStack(alignment: .leading, spacing: 7) {
          DeskNote(connection.name + "　" + warning, warning: true)
          if let date = hub.snapshots[connection.id]?.checkedAt {
            DeskNote("最終取得　" + date.workTimestamp)
          }
          TimelineView(.periodic(from: .now, by: 10)) { clock in
            let retry = hub.snapshots[connection.id]?.retryAfter
            VStack(alignment: .leading, spacing: 7) {
              if let retry, clock.date < retry { DeskNote(retry.workTime + " 以降に再確認できます。") }
              HStack {
                Button("再確認") { hub.refresh(connection.id) }.buttonStyle(.manta(.link))
                  .disabled(hub.loading.contains(connection.id) || clock.date < (retry ?? .distantPast))
                Button("接続設定") { store.navigate(.services) }.buttonStyle(.manta(.link))
              }
            }
          }
        }.padding(12).background(Color.mantaCaution, in: RoundedRectangle(cornerRadius: 10))
      } else if hub.loading.contains(connection.id) {
        DeskNote(connection.name + "を確認しています…")
      }
    }
  }
}

struct ServiceFooter: View {
  @EnvironmentObject private var hub: ServiceHub
  @EnvironmentObject private var store: Store
  @Environment(\.display) private var display

  var body: some View {
    let complete = hub.snapshots.values.filter(\.complete)
    let checked = complete.compactMap(\.checkedAt).min()
    if !hub.connections.isEmpty {
      Hairline()
      HStack(spacing: 12) {
        Button { hub.refresh() } label: { Image(systemName: "arrow.clockwise") }
          .buttonStyle(.plain).disabled(!hub.loading.isEmpty).help("連携先を再確認")
          .accessibilityLabel("連携先を再確認")
        if !hub.loading.isEmpty {
          Text("連携先を確認中…")
        } else if complete.count != hub.connections.count {
          Text("未確認の接続があります").foregroundStyle(Color.mantaWarning)
        } else if let checked {
          Text("\(complete.count) 件の連携先を \(checked.workTime) に確認")
        }
        Spacer()
        Button { store.navigate(.services) } label: {
          Label("読み取り専用", systemImage: "eye")
          Image(systemName: "chevron.right")
        }.buttonStyle(.plain)
      }.font(display.ui(12, .medium)).foregroundStyle(Color.mantaMuted)
        .padding(.horizontal, 20).frame(height: 35).background(Color.mantaInspector)
    }
  }
}
