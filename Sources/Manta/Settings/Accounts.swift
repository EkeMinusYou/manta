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
            Button(adding ? "登録済みから選ぶ" : "＋ Mac から追加") { adding.toggle() }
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
          Text("ワーカーも同じアカウントで開始します。あとから変更できます。")
            .font(display.ui(12)).foregroundStyle(Color.mantaMuted)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: 26, alignment: .leading).padding(.top, 12)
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
    RegisterAccount { account in added = account }
    if !store.accounts.isEmpty {
      Hairline().padding(.top, 27).padding(.bottom, 18)
      HStack {
        Text("このプロフィールで使用中").font(display.ui(17, .bold))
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
      Text("利用を許可した Bot とそのワーカーだけが、このプロフィールで使用できます。")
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
      if store.executable(account.provider) == nil {
        Label("CLI がありません", systemImage: "exclamationmark.circle").foregroundStyle(Color.mantaWarning)
      } else if let link = account.link {
        Label("CLI 連携", systemImage: "link").foregroundStyle(display.accent.ink)
          .help(link.directory.path)
      } else {
        Text("既存の設定").foregroundStyle(Color.mantaMuted)
      }
    }.frame(minHeight: 75)
  }
}

struct RegisterAccount: View {
  @Environment(\.display) private var display
  @EnvironmentObject private var store: Store
  var compact = false
  let added: (Account) -> Void
  @State private var reload = 0
  @State private var scanning = true
  @State private var result: CLIAccounts?
  @State private var details = false

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 10) {
        if compact {
          Text("利用可能なアカウント").font(display.ui(13, .semibold))
        } else {
          Text("利用可能なアカウント").font(display.ui(17, .bold))
            .accessibilityAddTraits(.isHeader)
        }
        Spacer(minLength: 0)
        if scanning {
          ProgressView().controlSize(.small).accessibilityLabel("アカウントを確認中")
        }
        Button { reload += 1 } label: {
          Label("再読み込み", systemImage: "arrow.clockwise")
        }
        .buttonStyle(.manta(.secondary)).disabled(scanning).fixedSize()
      }.frame(minHeight: 34)
      if !compact {
        Text("CLI の認証を使います。設定と会話は Manta 専用です。")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      }
      if let result {
        let available = result.links.filter { link in
          !store.accounts.contains { $0.provider == link.provider && $0.link?.subject == link.subject }
        }
        if available.isEmpty {
          Text(result.links.isEmpty ? "追加できるアカウントが見つかりません。" : "検出したアカウントはすべて登録済みです。")
            .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
        } else if compact {
          ScrollView { rows(available) }.frame(height: min(126, CGFloat(available.count) * 63))
        } else {
          rows(available)
        }
        if result.consoleOnly {
          HStack(alignment: .top, spacing: 8) {
            Image(systemName: "info.circle").foregroundStyle(Color.mantaMuted)
            VStack(alignment: .leading, spacing: 4) {
              Text("OpenCode Console のログインを検出しました").font(display.ui(13, .semibold))
              Text("OpenCode で Go 用 API キーを登録し、「再読み込み」を押してください。")
                .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
            }
          }.fixedSize(horizontal: false, vertical: true)
        }
        if !result.unavailable.isEmpty {
          DisclosureGroup("検出できなかった CLI（\(result.unavailable.count)）", isExpanded: $details) {
            VStack(alignment: .leading, spacing: 5) {
              ForEach(result.unavailable, id: \.self) { issue in Text(issue) }
              Text("普段使う CLI でログインを確認し、「再読み込み」を押してください。")
            }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 5)
          }.font(display.ui(12)).foregroundStyle(Color.mantaMuted)
        }
      } else {
        Text("ログイン済みのアカウントを確認しています…")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      }
    }
    .task(id: reload) {
      scanning = true
      #if MANTA_PREVIEW
      result = CLIAccounts(links: [
        CLILink(provider: .codex, directory: URL(fileURLWithPath: "/example/.codex"),
                subject: "1", label: "work@example.com"),
        CLILink(provider: .claude, directory: URL(fileURLWithPath: "/example/.claude"),
                subject: "2", label: "personal@example.com"),
      ], unavailable: ["Antigravity の CLI が見つかりません。"], consoleOnly: true)
      #else
      let scan = await CLIAccounts.detect()
      guard !Task.isCancelled else { return }
      result = scan
      #endif
      scanning = false
    }
  }

  private func rows(_ links: [CLILink]) -> some View {
    VStack(spacing: 0) {
      ForEach(links, id: \.self) { link in
        HStack(spacing: 13) {
          SettingsIcon(systemName: "person.crop.circle")
          VStack(alignment: .leading, spacing: 4) {
            Text(link.provider.title).font(display.ui(14, .semibold))
            Text(verbatim: link.label).font(display.ui(13)).foregroundStyle(Color.mantaMuted)
              .lineLimit(1).truncationMode(.middle)
          }.help(link.label + "\n" + link.directory.path)
          Spacer(minLength: 0)
          Button("追加") {
            let account = link.account()
            store.addAccount(account)
            if store.accounts.contains(account) { added(account) }
          }.buttonStyle(.manta(.secondary, width: 76)).disabled(scanning)
            .accessibilityLabel(link.label + " を追加")
        }.frame(height: 63)
      }
    }
  }
}
