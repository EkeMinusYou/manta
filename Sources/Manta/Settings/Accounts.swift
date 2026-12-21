import SwiftUI

struct NewBotView: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @Environment(\.dismiss) private var dismiss
  @State var name = ""
  @State var accountID = ""
  var onCreate: ((Bot) -> Void)?
  @State private var adding = false
  @FocusState private var focused: Bool

  private var clean: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var addingAccount: Bool { adding || store.accounts.isEmpty }
  private var account: Account? { store.accounts.first { $0.id == accountID } }

  private func create(account: String = "") {
    if let bot = store.addBot(clean, accountID: account, open: onCreate == nil) {
      onCreate?(bot)
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: 0) {
        HStack(spacing: 13) {
          BotAvatar(size: 38, colorIndex: store.bots.count)
          VStack(alignment: .leading, spacing: 6) {
            Text("新しい Bot").font(display.ui(21, .bold))
            Text("一つの会話に仕事と記憶を引き継ぎます。")
              .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
          }
        }
        Text("名前").font(display.ui(14, .bold)).padding(.top, 34).padding(.bottom, 11)
        TextField("例　ミナ", text: $name)
          .textFieldStyle(.plain).focused($focused)
          .fieldBorder(focused: focused).accessibilityLabel("Bot の名前")
        HStack {
          Text("会話に使うアカウント").font(display.ui(14, .bold))
          Spacer()
          if !store.accounts.isEmpty {
            Button(adding ? "登録済みから選ぶ" : "＋ 新しく登録") { adding.toggle() }
              .buttonStyle(.manta(.link))
          }
        }.padding(.top, 19).padding(.bottom, 9)
        if addingAccount {
          RegisterAccount(compact: true) { account in
            accountID = account.id
            adding = false
          }
        } else {
          ChoiceMenu(
            label: "会話に使うアカウント", selection: $accountID,
            options: [.init("", "選んでください")] + store.accounts.map(DropdownOption.account))
          HStack(spacing: 8) {
            Text("ワーカーも同じアカウントで開始します。あとから変更できます。")
              .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
              .fixedSize(horizontal: false, vertical: true)
            if let account {
              Spacer(minLength: 0)
              LoginButton(account: account, compact: true)
            }
          }.frame(minHeight: 26).padding(.top, 12)
        }
      }.padding(.horizontal, 28).padding(.top, 28).padding(.bottom, 12)
      Hairline()
      HStack(spacing: 8) {
        Button("名前だけで作成") { create() }
          .buttonStyle(.manta(.link)).disabled(clean.isEmpty)
        Spacer(minLength: 0)
        Button("キャンセル", role: .cancel) { dismiss() }
          .buttonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        Button(store.showsSettings || onCreate != nil ? "作成" : "作成して開く") { create(account: accountID) }
          .buttonStyle(.manta(.primary, width: 121)).keyboardShortcut(.defaultAction)
          .disabled(addingAccount || account == nil || clean.isEmpty)
      }.padding(.horizontal, 28).frame(height: 76)
    }
    .frame(width: 500).background(Color.mantaSurface)
    .onAppear { focused = true }
  }
}

struct AccountSettings: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  @State private var added: Account?
  let editMainBot: (Bot.ID) -> Void

  var body: some View {
    if let bot = store.mainBot {
      HStack(spacing: 15) {
        SettingsIcon(systemName: "bubble.left.and.bubble.right")
        VStack(alignment: .leading, spacing: 6) {
          Text("メイン担当 · " + bot.name).font(display.ui(16, .semibold))
            .lineLimit(1).truncationMode(.middle).help(bot.name)
          let account = store.accounts.first { $0.id == bot.main.accountID && bot.allowed.contains($0.id) }
          let prompt = store.accounts.isEmpty ? "まず下でアカウントを追加してください。" : "会話に使うアカウントを選んでください。"
          Text(account?.label ?? prompt)
            .font(display.ui(13)).foregroundStyle(Color.mantaMuted).lineLimit(2)
        }
        Spacer(minLength: 0)
        Button("Bot の会話設定…") { editMainBot(bot.id) }
          .buttonStyle(.manta(.secondary)).fixedSize().disabled(store.accounts.isEmpty)
      }
      Hairline().padding(.vertical, 22)
    }
    Text("アカウントを追加").font(display.ui(17, .bold))
      .accessibilityAddTraits(.isHeader).frame(minHeight: 34)
      .padding(.bottom, 16)
    RegisterAccount { account in added = account }
    if !store.accounts.isEmpty {
      Hairline().padding(.top, 27).padding(.bottom, 18)
      HStack {
        Text("登録済み").font(display.ui(17, .bold))
          .accessibilityAddTraits(.isHeader)
        Spacer()
        if !store.bots.isEmpty {
          Button("Bot に利用を許可する…") {
            store.settingsBotTab = .basics
            store.settingsPage = .bot
          }.buttonStyle(.manta(.link))
        }
      }.padding(.bottom, 6)
      let accounts = store.accounts.sorted { $0 == added && $1 != added }
      ForEach(accounts) { account in
        if account.id != accounts.first?.id { Hairline() }
        accountRow(account)
      }
      Text(
        store.accounts.contains { store.executable($0.provider) == nil }
          ? "見つからない CLI は、インストールしてからログインしてください。"
          : "初回はターミナルで認証してください。"
      )
      .font(display.ui(13)).foregroundStyle(Color.mantaMuted).padding(.top, 11)
    }
  }

  private func accountRow(_ account: Account) -> some View {
    let users = store.bots.filter { $0.allowed.contains(account.id) }.map(\.name)
    let subtitle =
      users.isEmpty
      ? (account == added ? "追加済み · Bot の利用許可は未設定" : "利用を許可した Bot はありません")
      : users.joined(separator: "、") + "に許可"
    return HStack(spacing: 13) {
      SettingsIcon(systemName: "key")
      VStack(alignment: .leading, spacing: 5) {
        Text(account.label).font(display.ui(14, .semibold))
          .lineLimit(1).truncationMode(.middle).help(account.label)
        Text(subtitle).font(display.ui(12)).foregroundStyle(Color.mantaMuted)
          .lineLimit(1).help(subtitle)
      }
      Spacer(minLength: 0)
      LoginButton(account: account)
    }.frame(minHeight: 75)
  }
}

struct LoginButton: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  let account: Account
  var compact = false
  @State private var requested = false

  var body: some View {
    let installed = store.executable(account.provider) != nil
    VStack(alignment: .trailing, spacing: 4) {
      if installed {
        Button("ログイン…") {
          store.login(account)
          requested = store.error == nil
        }.buttonStyle(.manta(compact ? .link : .secondary, width: compact ? 0 : 106))
          .accessibilityLabel(account.label + "でログイン")
        if requested {
          Text("ターミナルで認証してください。")
            .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
        }
      } else {
        Label("\(account.provider.command) が見つかりません", systemImage: "exclamationmark.circle")
          .font(display.ui(12)).foregroundStyle(Color.mantaWarning)
      }
    }.fixedSize().onChange(of: account.id) { requested = false }
  }
}

struct RegisterAccount: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  var compact = false
  @State private var provider: Provider = .codex
  @State var name = ""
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
    VStack(alignment: .leading, spacing: 12) {
      SettingsLine(title: "エージェント") {
        ChoiceMenu(
          label: "エージェント", selection: $provider,
          options: Provider.allCases.map { .init($0, $0.title) })
      }
      SettingsLine(title: "識別名") {
        HStack(spacing: 10) {
          TextField(
            "識別名", text: $name,
            prompt: Text(compact ? "例　work" : "例　personal、work").foregroundStyle(Color.mantaMuted)
          )
          .modifier(MantaField()).accessibilityLabel("アカウントの識別名")
          .onSubmit(register)
          Button("登録", action: register).buttonStyle(.manta(.secondary, width: 86))
            .disabled(validation != nil)
        }
      }
      if !name.isEmpty, let validation {
        Label(validation, systemImage: "exclamationmark.circle")
          .font(display.ui(13)).foregroundStyle(Color.mantaWarning)
      } else {
        Text("ログイン情報はアカウントごとに分けて保存します。")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      }
    }
  }

  private func register() {
    guard validation == nil else { return }
    let value = account
    store.addAccount(value)
    if store.accounts.contains(value) && store.error == nil {
      name = ""
      added(value)
    }
  }
}
