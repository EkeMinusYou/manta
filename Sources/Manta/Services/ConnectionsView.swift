import SwiftUI
import UniformTypeIdentifiers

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
            }.mantaButtonStyle(.manta(.link))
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
    .mantaSheet(item: $editing) { connection in
      ConnectionEditor(value: connection).environmentObject(hub).presentationSizing(.fitted)
    }
    .alert("接続を解除しますか？", isPresented: Binding(
      get: { removal != nil }, set: { if !$0 { removal = nil } }
    ), presenting: removal) { item in
      Button("解除", role: .destructive) {
        do { try hub.disconnect(item) } catch { hub.error = error.localizedDescription }
      }
      Button("キャンセル", role: .cancel) {}
    } message: { connection in
      Text(connection.gitHubAccount != nil
           ? "この Mac から接続と保存した認証情報を削除します。GitHub 側の承認とインストールは残ります。"
           : "この Mac の連携設定と追跡を削除します。送信済みのチャットと外部サービスのデータは残ります。")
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
        Button("編集") { editing = connection }.mantaButtonStyle(.manta(.link))
        Button("解除…") { removal = connection }.mantaButtonStyle(.manta(.plain))
      }
      let account = state?.account == connection.name ? "" : state?.account ?? ""
      let info = [connection.gitHubAccount.map { "@\($0.login) · OAuth" } ?? account,
                  connection.oauthClientID == nil ? "" : "OAuth", connection.server, connection.scopeSummary]
      DeskNote(info.filter { !$0.isEmpty }.joined(separator: " · "))
      if let warning = state?.warning {
        DeskNote(warning, warning: true)
        if let id = connection.gitHubAccount?.clientID {
          if let install = hub.gitHubApp?.installationURL(for: id) {
            Link("GitHub でインストール先を選ぶ", destination: install).mantaButtonStyle(.manta(.link))
          } else if id != hub.gitHubApp?.clientID {
            Link("GitHub App の設定を開く", destination: GitHubOAuth.settingsURL).mantaButtonStyle(.manta(.link))
          }
        }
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
  @State private var value: ServiceConnection
  @State private var token = ""
  @State private var problem: String?
  @State private var oauthChoice: Bool?
  @StateObject private var browser = BrowserSignIn()
  @State private var desktop: DesktopClient?
  @State private var publicID = ""
  @State private var importing = false
  @State private var changing = false
  @StateObject private var signIn: GitHubSignIn

  init(value: ServiceConnection, stage: GitHubSignIn.Stage = .idle) {
    var draft = value
    if draft.name.isEmpty { draft.name = draft.kind.rawValue }
    _value = State(initialValue: draft)
    _signIn = StateObject(wrappedValue: GitHubSignIn(stage: stage))
  }

  private var existing: Bool { hub.connections.contains { $0.id == value.id } }
  private var oauth: Bool {
    value.kind == .github && (oauthChoice ?? (!existing || value.gitHubAccount != nil))
  }

  private var useBrowser: Bool {
    value.kind != .github && (oauthChoice ?? (!existing || value.oauthClientID != nil))
  }

  private var linked: Bool {
    browser.grant != nil || (!changing && value.oauthClientID != nil && hub.hasLogin(value))
  }

  private func prepare() {
    desktop = hub.desktopClient(for: value)
    publicID = desktop?.client_id ?? value.oauthClientID ?? ""
  }

  private func login() {
    do {
      let app: DesktopClient
      if value.kind == .calendar {
        guard let desktop else { importing = true; return }
        app = desktop
      } else {
        app = DesktopClient(client_id: publicID.trimmingCharacters(in: .whitespacesAndNewlines), client_secret: nil)
      }
      problem = nil
      try browser.start(BrowserOAuth(value, app: app))
    } catch { problem = error.localizedDescription }
  }

  private var account: GitHubAccount? {
    signIn.grant?.account ?? (hub.hasLogin(value) ? value.gitHubAccount : nil)
  }

  private var clientID: String? {
    signIn.grant?.account.clientID ?? value.gitHubAccount?.clientID ?? hub.gitHubClientID
  }

  var body: some View {
    VStack(spacing: 0) {
      if signIn.stage == .idle {
        editor
      } else {
        GitHubSignInView(signIn: signIn)
      }
    }
    .padding(26).frame(width: 560).background(Color.mantaSurface)
    .onAppear { if value.kind != .github { prepare() } }
    .onChange(of: value.server) { _, _ in
      browser.grant = nil
      prepare()
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { result in
      do {
        let url = try result.get()
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        desktop = try DesktopClient.google(Data(contentsOf: url))
        problem = nil
        browser.warning = nil
      } catch { problem = "Google のデスクトップ アプリ用 JSON を選んでください。" }
    }
    .onDisappear { signIn.close(); browser.cancel() }
    .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
      signIn.cancel()
      browser.cancel()
    }
  }

  private var editor: some View {
    VStack(alignment: .leading, spacing: value.kind == .github ? 12 : 15) {
      DeskTitle(value.kind.rawValue + " の接続")
      ViewThatFits(in: .vertical) {
        fields.fixedSize(horizontal: false, vertical: true)
        ScrollView { fields }.frame(height: 394)
      }.frame(maxHeight: 394).fixedSize(horizontal: false, vertical: true)
      .disabled(browser.running)
      if let message = problem ?? browser.warning { DeskNote(message, warning: true) }
      actions
    }
  }

  private var fields: some View {
    VStack(alignment: .leading, spacing: value.kind == .github ? 12 : 15) {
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
        DeskNote("アクセスできるリポジトリをまとめて確認します。")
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
      Group {
        SettingsLine(title: "認証方法") {
          Segments(label: "認証方法", selection: Binding(
            get: { oauth || useBrowser },
            set: { oauthChoice = $0; problem = nil; signIn.cancel(); browser.warning = nil }
          ), items: [(true, "OAuth"), (false, "トークン")])
        }
      }
      if oauth { gitHubLogin }
      else if useBrowser { browserLogin }
      else { manualLogin }
    }
  }

  private var actions: some View {
    HStack(spacing: 12) {
      if oauth, let clientID {
        Button(clientID == hub.gitHubApp?.clientID ? "別の App を使う" : "GitHub App の設定") {
          problem = nil
          signIn.setup(clientID)
        }.mantaButtonStyle(.manta(.link))
      }
      Spacer()
      Button("キャンセル", role: .cancel) { dismiss() }
        .mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
      if browser.running {
        ProgressView().controlSize(.small)
        Text("ブラウザで承認してください").font(display.ui(13))
      } else if useBrowser && !linked {
        Button(value.kind == .calendar ? "Google でログイン" : value.kind.rawValue + " でログイン", action: login)
          .mantaButtonStyle(.manta(.primary))
          .disabled(value.kind == .calendar ? desktop == nil : publicID.isEmpty)
      } else if oauth && account == nil {
        Button(clientID == nil ? "GitHub App を設定" : "GitHub でログイン") {
          do {
            _ = try value.validated()
            problem = nil
            if let clientID { signIn.start(hub.gitHub, clientID: clientID) }
            else { signIn.setup(nil) }
          } catch { problem = error.localizedDescription }
        }.mantaButtonStyle(.manta(.primary))
      } else {
        Button("保存して確認", action: save).mantaButtonStyle(.manta(.primary)).keyboardShortcut("s")
      }
    }
  }

  @ViewBuilder private var browserLogin: some View {
    if linked {
      HStack {
        DeskNote(browser.grant == nil ? "OAuth で接続済み" : "認証しました。保存すると接続を更新します。")
        Spacer()
        Button("ログインし直す") {
          changing = true
          browser.grant = nil
          problem = nil
        }.mantaButtonStyle(.manta(.link))
      }
      loginStorage
    } else if value.kind == .calendar {
      if let desktop {
        Text(verbatim: desktop.client_id).font(display.ui(13)).lineLimit(1).truncationMode(.middle)
      } else {
        DeskNote("Google Cloud で Calendar API を有効にし、デスクトップ アプリ用の OAuth クライアントを作成してください。")
      }
      HStack(spacing: 16) {
        Link("Calendar API ↗", destination: URL(string: "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com")!)
        Link("クライアントを作成 ↗", destination: URL(string: "https://console.cloud.google.com/auth/clients/create")!)
        Button("JSON を選ぶ…") { importing = true }
      }.mantaButtonStyle(.manta(.link))
    } else {
      SettingsLine(title: "Client ID") {
        TextField("アプリの Client ID", text: $publicID).modifier(MantaField())
      }
      DeskNote(value.kind == .slack
        ? "Slack App の OAuth & Permissions で PKCE を有効にし、次の Redirect URL を登録してください。"
        : "機密クライアントをオフにし、次のリダイレクト URI を登録してください。")
      let uri = BrowserOAuth.redirect(value.kind)
      HStack(spacing: 12) {
        Text(verbatim: uri).font(display.ui(12)).textSelection(.enabled)
        Button("コピー") {
          NSPasteboard.general.clearContents()
          NSPasteboard.general.setString(uri, forType: .string)
        }
        if value.kind == .slack {
          Link("Slack Apps ↗", destination: URL(string: "https://api.slack.com/apps")!)
        } else if value.serviceRoot != nil, let root = URL(string: value.server) {
          Link("Gitea 設定 ↗", destination: root.appending(path: "user/settings/applications"))
        }
      }.mantaButtonStyle(.manta(.link))
    }
  }

  @ViewBuilder private var loginStorage: some View {
    Toggle("次回も使うためにキーチェーンに保存", isOn: $value.keepLogin)
      .toggleStyle(MantaSwitch())
    if problem == nil {
      DeskNote(value.keepLogin ? "読み取れない場合は接続を止めます。" : "認証情報は今回の起動中だけ保持します。")
    }
  }

  @ViewBuilder private var manualLogin: some View {
    DeskNote(value.kind.loginHint)
    SecureField(value.gitHubAccount == nil && value.oauthClientID == nil && hub.hasLogin(value) ? "変更する場合だけ入力" : "認証情報を入力",
                text: $token)
      .modifier(MantaField()).accessibilityLabel("認証情報")
    loginStorage
  }

  @ViewBuilder private var gitHubLogin: some View {
    if let account {
      SettingsLine(title: "アカウント") {
        HStack {
          Text(verbatim: "@" + account.login).font(display.ui(15, .semibold))
            .lineLimit(1).truncationMode(.middle).help("@" + account.login)
          Spacer()
          Button("ログインし直す") {
            problem = nil
            signIn.start(hub.gitHub, clientID: account.clientID)
          }.mantaButtonStyle(.manta(.link))
        }
      }
      if let old = value.gitHubAccount, old.id != account.id {
        DeskNote("保存すると @\(old.login) から @\(account.login) に切り替わります。")
      } else if value.gitHubAccount == nil && hub.connections.contains(where: { $0.id == value.id && $0.keepLogin }) {
        DeskNote("保存すると、この接続の古いトークンは置き換えられます。")
      }
      loginStorage
    } else if clientID == nil {
      DeskNote("初回は GitHub App を登録します。\nレビュー依頼を読むための設定を順に案内します。")
    } else if let previous = value.gitHubAccount {
      DeskNote("前回は @\(previous.login) で接続しました。もう一度ログインしてください。")
    } else if let install = hub.gitHubApp?.installationURL(for: clientID) {
      DeskNote("初回は、レビューを確認する個人や組織に GitHub App をインストールします。")
      Link(destination: install) {
        Label("GitHub でインストール先を選ぶ", systemImage: "arrow.up.right.square")
      }.mantaButtonStyle(.manta(.link))
    } else {
      DeskNote("ブラウザで GitHub にログインし、接続するアカウントを確認します。")
    }
    if let warning = signIn.warning { DeskNote(warning, warning: true) }
  }

  private func save() {
    do {
      var input = value
      input.gitHubAccount = oauth ? account : nil
      guard !oauth || input.gitHubAccount != nil else { return }
      input.oauthClientID = useBrowser ? (browser.grant?.app.client_id ?? value.oauthClientID) : nil
      let saved = try hub.configure(input, token: oauth || useBrowser ? "" : token, grant: oauth ? signIn.grant : nil,
                                    browserGrant: useBrowser ? browser.grant : nil)
      hub.refresh(saved.id)
      token = ""
      dismiss()
    } catch { problem = error.localizedDescription }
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
                Button("再確認") { hub.refresh(connection.id) }.mantaButtonStyle(.manta(.link))
                  .disabled(hub.loading.contains(connection.id) || clock.date < (retry ?? .distantPast))
                Button("接続設定") { store.navigate(.services) }.mantaButtonStyle(.manta(.link))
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
          .mantaButtonStyle(.plain).disabled(!hub.loading.isEmpty).help("連携先を再確認")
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
        }.mantaButtonStyle(.plain)
      }.font(display.ui(12, .medium)).foregroundStyle(Color.mantaMuted)
        .padding(.horizontal, 20).frame(height: 35).background(Color.mantaInspector)
    }
  }
}
