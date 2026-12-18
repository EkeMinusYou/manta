import SwiftUI

struct NewBotView: View {
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var accountID = ""
  @State private var adding = false
  @FocusState private var focused: Bool

  private var clean: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var addingAccount: Bool { adding || store.accounts.isEmpty }

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      HStack(spacing: 14) {
        BotAvatar(size: 44, colorIndex: store.bots.count)
        VStack(alignment: .leading, spacing: 5) {
          Text("新しい Bot").font(.title2.bold())
          Text("一つの会話に仕事と記憶を引き継ぎます。").foregroundStyle(Color.mantaMuted)
        }
      }
      VStack(alignment: .leading, spacing: 8) {
        Text("名前").font(.headline)
        TextField("例　ミナ", text: $name)
          .textFieldStyle(.roundedBorder).controlSize(.large)
          .focused($focused).accessibilityLabel("Bot の名前")
      }
      VStack(alignment: .leading, spacing: 12) {
        HStack {
          Text("会話に使うアカウント").font(.headline)
          Spacer()
          if !store.accounts.isEmpty {
            Button(adding ? "登録済みから選ぶ" : "＋ 新しく登録") { adding.toggle() }.buttonStyle(.borderless)
          }
        }
        if addingAccount {
          RegisterAccount { account in
            accountID = account.id
            adding = false
          }
        } else {
          Picker("会話に使うアカウント", selection: $accountID) {
            Text("選んでください").tag("")
            ForEach(store.accounts) { Text($0.label).tag($0.id) }
          }.labelsHidden().controlSize(.large).frame(maxWidth: .infinity)
          if let account = store.accounts.first(where: { $0.id == accountID }) {
            LoginButton(account: account)
          }
          Text("ワーカーも同じアカウントを使います。あとから変更できます。")
            .font(.callout).foregroundStyle(Color.mantaMuted)
        }
      }
      Hairline()
      HStack {
        Button("名前だけで作成") { store.addBot(clean) }
          .buttonStyle(.borderless).disabled(clean.isEmpty)
        Spacer()
        Button("キャンセル", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction)
        Button("作成して開く") { store.addBot(clean, accountID: accountID) }
          .buttonStyle(ActionStyle(primary: true)).keyboardShortcut(.defaultAction)
          .disabled(addingAccount || accountID.isEmpty || clean.isEmpty)
      }
    }
    .padding(27).frame(width: 500).background(Color.mantaSurface)
    .onAppear { focused = true }
  }
}

struct AccountSettings: View {
  @EnvironmentObject private var store: Store
  @State private var added: Account?

  var body: some View {
    Text("アカウントを追加").font(.headline)
    RegisterAccount { account in added = account }
    if !store.accounts.isEmpty {
      Hairline()
      Text("登録済み").font(.headline)
      ForEach(store.accounts) { account in
        VStack(alignment: .leading, spacing: 8) {
          HStack {
            Label(account.label, systemImage: "person.crop.circle").font(.headline)
              .lineLimit(1).truncationMode(.middle).help(account.label)
            Spacer()
            if account == added {
              Text("追加済み").foregroundStyle(Color.mantaAccent)
            }
          }
          LoginButton(account: account)
        }
      }
      if store.bot != nil {
        Button("Bot に利用を許可する…") { store.settingsPage = .bot }
          .buttonStyle(ActionStyle())
      }
    }
  }
}

private struct LoginButton: View {
  @EnvironmentObject private var store: Store
  let account: Account
  @State private var requested = false

  var body: some View {
    let installed = store.executable(account.provider) != nil
    HStack(spacing: 8) {
      Text(
        installed
          ? (requested ? "ターミナルで認証を完了してください。" : "初回はターミナルで認証してください。")
          : "「\(account.provider.command)」が見つかりません。"
      )
      .font(.callout)
      .foregroundStyle(installed ? Color.mantaMuted : Color.mantaWarning)
      Spacer()
      Button("ログイン…") {
        store.login(account)
        requested = store.error == nil
      }.disabled(!installed).accessibilityLabel(account.label + "でログイン")
    }.onChange(of: account.id) { requested = false }
  }
}

private struct RegisterAccount: View {
  @EnvironmentObject private var store: Store
  @State private var provider: Provider = .codex
  @State private var name = ""
  let added: (Account) -> Void

  private var account: Account {
    Account(provider: provider, name: name.trimmingCharacters(in: .whitespacesAndNewlines))
  }
  private var validation: String? {
    if !Library.valid(account.name) || account.name.first == "-" || account.name.first == "_" {
      return "英数字で始め、英数字・ハイフン・下線を使って64文字以内で入力してください。"
    }
    if store.accounts.contains(where: { $0.id.caseInsensitiveCompare(account.id) == .orderedSame })
    {
      return "同じエージェントにこの名前が登録されています。"
    }
    return nil
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 11) {
      Picker("エージェント", selection: $provider) {
        ForEach(Provider.allCases) { Text($0.title).tag($0) }
      }
      HStack {
        TextField("識別名（例　personal、work）", text: $name)
          .textFieldStyle(.roundedBorder).accessibilityLabel("アカウントの識別名")
        Button("登録") {
          let value = account
          store.addAccount(value)
          if store.accounts.contains(value) && store.error == nil {
            name = ""
            added(value)
          }
        }.buttonStyle(ActionStyle()).disabled(validation != nil)
      }
      if !name.isEmpty, let validation {
        Label(validation, systemImage: "exclamationmark.circle")
          .font(.callout).foregroundStyle(Color.mantaWarning)
      } else {
        Text("ログイン情報はアカウントごとに分けて保存します。")
          .font(.callout).foregroundStyle(Color.mantaMuted)
      }
    }
  }
}
