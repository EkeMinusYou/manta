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
              .mantaButtonStyle(.manta(.link))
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
          .mantaButtonStyle(.manta(.link)).disabled(clean.isEmpty)
        Spacer(minLength: 0)
        Button("キャンセル", role: .cancel) { dismiss() }
          .mantaButtonStyle(.manta(.plain)).keyboardShortcut(.cancelAction)
        Button(store.showsSettings || onCreate != nil ? "作成" : "作成して開く") { create(account: accountID) }
          .mantaButtonStyle(.manta(.primary, width: 121)).keyboardShortcut(.defaultAction)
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
  @State private var removing: Account?
  let editBot: (Bot.ID, BotSettingsTab) -> Void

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
        Button("Bot の会話設定…") { editBot(bot.id, store.conversationSettingsTab(for: bot.id)) }
          .mantaButtonStyle(.manta(.secondary)).fixedSize().disabled(store.accounts.isEmpty)
      }
      Hairline().padding(.vertical, 22)
    }
    RegisterAccount { account in added = account }
    if !store.accounts.isEmpty {
      Hairline().padding(.top, 27).padding(.bottom, 18)
      HStack {
        Text("このプロフィールに登録済み").font(display.ui(17, .bold))
          .accessibilityAddTraits(.isHeader)
        Spacer()
        if !store.bots.isEmpty {
          Button("Bot に利用を許可する…") {
            store.settingsBotTab = .basics
            store.settingsPage = .bot
          }.mantaButtonStyle(.manta(.link))
        }
      }.padding(.bottom, 6)
      .alert("アカウントの登録解除", isPresented: Binding(
        get: { removing != nil }, set: { if !$0 { removing = nil } }
      ), presenting: removing) { account in
        if let bot = store.botsUsing(account).first {
          Button("「" + bot.name + "」の設定を開く") { editBot(bot.id, .basics) }
        } else {
          Button("登録解除", role: .destructive) { store.removeAccount(account) }
        }
        Button("キャンセル", role: .cancel) {}
      } message: { account in
        let users = store.botsUsing(account)
        if users.isEmpty {
          Text("「" + account.label + "」をこのプロフィールから外しますか？CLI の認証情報、設定、会話履歴は残ります。"
            + (account.link == nil ? "既存の設定はこの画面から元に戻せません。" : "ログイン中の CLI から再登録できます。"))
        } else {
          Text("「" + account.label + "」は " + users.map(\.name).joined(separator: "、")
            + " に利用を許可しています。各 Bot の「基本」で利用許可を外して保存してください。")
        }
      }
      let accounts = store.accounts.sorted { $0 == added && $1 != added }
      ForEach(accounts) { account in
        if account.id != accounts.first?.id { Hairline() }
        accountRow(account)
      }
      Text("登録を解除しても CLI の認証情報と会話履歴は残ります。")
        .font(display.ui(13)).foregroundStyle(Color.mantaMuted).padding(.top, 11)
    }
  }

  private func accountRow(_ account: Account) -> some View {
    let users = store.botsUsing(account).map(\.name)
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
        Label(link.sharesOpenCode ? "設定・履歴を共有" : "CLI 連携", systemImage: "link").foregroundStyle(display.accent.ink)
          .help(link.directory.path)
      } else {
        Text("既存の設定").foregroundStyle(Color.mantaMuted)
      }
      Button("登録解除…") { removing = account }
        .mantaButtonStyle(.manta(.secondary)).fixedSize()
        .accessibilityLabel(account.label + " の登録を解除")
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
        .mantaButtonStyle(.manta(.secondary)).disabled(scanning).fixedSize()
      }.frame(minHeight: 34)
      if !compact {
        Text("普段使っている CLI のログインを利用します。")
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
          ScrollView { rows(available) }.frame(height: min(139, CGFloat(available.count) * 63 + (available.contains(where: \.sharesOpenCode) ? 13 : 0)))
        } else {
          rows(available)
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
        CLILink(provider: .go, directory: URL(fileURLWithPath: "/example/.local/share"),
                subject: "console:3", label: "work@example.com · Studio"),
      ], unavailable: ["Antigravity の CLI が見つかりません。"])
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
            if link.sharesOpenCode {
              Text("OpenCode と設定・履歴を共有").font(display.ui(12)).foregroundStyle(display.accent.ink)
            }
          }.help(link.label + "\n" + link.directory.path)
          Spacer(minLength: 0)
          Button("追加") {
            let account = link.account()
            store.addAccount(account)
            if store.accounts.contains(account) { added(account) }
          }.mantaButtonStyle(.manta(.secondary, width: 76)).disabled(scanning)
            .accessibilityLabel(link.label + " を追加")
        }.frame(height: link.sharesOpenCode ? 76 : 63)
      }
    }
  }
}
