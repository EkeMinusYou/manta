import SwiftUI

struct GitHubSignInView: View {
  @EnvironmentObject private var hub: ServiceHub
  @Environment(\.display) private var display
  @ObservedObject var signIn: GitHubSignIn

  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      switch signIn.stage {
      case .setup:
        DeskTitle("GitHub App の初回設定")
        DeskNote(signIn.warning ?? "一度登録すれば、次の接続からは同じ GitHub App でログインできます。",
                 warning: signIn.warning != nil)
        ViewThatFits(in: .vertical) {
          steps.fixedSize(horizontal: false, vertical: true)
          ScrollView { steps }.frame(height: 355)
        }.frame(maxHeight: 355).fixedSize(horizontal: false, vertical: true)
        HStack(spacing: 12) {
          Spacer()
          Button("戻る") { signIn.cancel() }.mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
          Button("ログインに進む") {
            signIn.start(hub.gitHub, clientID: signIn.clientID)
          }.mantaButtonStyle(.manta(.primary)).keyboardShortcut(.defaultAction)
            .disabled(signIn.clientID.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      case .code(let code):
        GitHubDeviceCode(code: code, cancel: signIn.cancel)
      case .requesting:
        DeskTitle("GitHub の接続")
        HStack(spacing: 12) {
          ProgressView().controlSize(.small)
          DeskNote("認証コードを取得しています…")
          Spacer()
          Button("中止") { signIn.cancel() }.mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        }
      case .idle: EmptyView()
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  private var steps: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack {
        heading("1", "GitHub App を登録")
        Spacer()
        Link(destination: signIn.registrationURL) {
          Label("登録画面を開く", systemImage: "arrow.up.right.square")
        }.mantaButtonStyle(.manta(.link))
      }
      DeskNote("「Enable Device Flow」をオンにして作成します。PR は読み取り専用、Webhook はオフに設定済みです。")
      DeskNote("別の組織でも使う場合は「Any account」（公開）を選びます。")
      Hairline()
      heading("2", "確認するリポジトリを許可")
      DeskNote("作成したアプリの「Install App」から、個人や組織ごとにインストールします。組織によっては管理者の承認が必要です。")
      Hairline()
      HStack {
        heading("3", "Client ID を入力")
        Spacer()
        Link("登録済みのアプリを見る", destination: GitHubOAuth.settingsURL).mantaButtonStyle(.manta(.link))
      }
      TextField("GitHub App の General にある Client ID", text: $signIn.clientID)
        .modifier(MantaField()).accessibilityLabel("GitHub App の Client ID")
      DeskNote("Client secret や秘密鍵は不要です。")
    }
  }

  private func heading(_ number: String, _ title: String) -> some View {
    HStack(spacing: 9) {
      Text(number).font(display.ui(13, .bold))
        .foregroundStyle(display.accent.ink)
        .frame(width: 24, height: 24).background(display.accent.tint, in: Circle())
      Text(title).font(display.ui(15, .semibold))
    }
  }
}

private struct GitHubDeviceCode: View {
  @Environment(\.display) private var display
  let code: GitHubOAuth.Code
  let cancel: () -> Void
  @State private var copiedAt: Int?
  @State private var problem: String?

  var body: some View {
    DeskTitle("GitHub で認証")
    DeskNote("次のコードを github.com/login/device に入力してください。")
    Text(verbatim: code.value)
      .font(.system(size: 28, weight: .semibold, design: .monospaced)).tracking(2)
      .textSelection(.enabled).accessibilityLabel("認証コード " + code.value.map(String.init).joined(separator: " "))
      .frame(maxWidth: .infinity, minHeight: 72)
      .background(Color.mantaSegments, in: RoundedRectangle(cornerRadius: 10))
    DeskNote("GitHub でアプリ名とアカウントを確認して承認してください。\n承認が完了すると、ここにアカウント名が表示されます。")
    if let problem { DeskNote(problem, warning: true) }
    Hairline()
    HStack(spacing: 10) {
      ProgressView().controlSize(.small)
      ViewThatFits(in: .horizontal) {
        DeskLabel("承認待ち · " + code.expires.workTime + " まで").fixedSize()
        DeskLabel(code.expires.workTime + " まで").fixedSize()
      }
      Spacer()
      Button("中止", action: cancel).mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction).fixedSize()
      Button {
        let board = NSPasteboard.general
        board.clearContents()
        board.setData(Data(), forType: .init("org.nspasteboard.TransientType"))
        let copied = board.setString(code.value, forType: .string)
        copiedAt = board.changeCount
        let opened = NSWorkspace.shared.open(GitHubOAuth.verificationURL)
        problem = !opened ? "ブラウザで https://github.com/login/device を開いてください。"
          : (copied ? nil : "コピーできませんでした。表示されたコードを直接入力してください。")
      } label: {
        Label("コピーして GitHub を開く", systemImage: "arrow.up.right.square")
      }.mantaButtonStyle(.manta(.primary)).keyboardShortcut(.defaultAction).fixedSize()
    }
    .onDisappear(perform: clearCode)
    .onReceive(NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)) { _ in
      clearCode()
    }
  }

  private func clearCode() {
    if let copiedAt, NSPasteboard.general.changeCount == copiedAt {
      NSPasteboard.general.clearContents()
    }
  }
}
