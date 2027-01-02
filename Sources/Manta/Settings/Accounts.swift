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
  private var addingAccount: Bool { adding || store.linkedAccounts.isEmpty }
  private var account: Account? { store.linkedAccounts.first { $0.id == accountID } }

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
          if !store.linkedAccounts.isEmpty {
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
            options: [.init("", "選んでください")] + store.linkedAccounts.map(DropdownOption.account))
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
  @State private var removing: Account?
  @State private var transfer: AccountTransfer?
  let editBot: (Bot.ID, BotSettingsTab) -> Void

  var body: some View {
    let linked = store.linkedAccounts
    let unlinked = store.accounts.filter { $0.link == nil && !store.botsUsing($0).isEmpty }
    VStack(alignment: .leading, spacing: 0) {
      if !linked.isEmpty {
        HStack {
          heading("このプロフィールのアカウント")
          Spacer()
          if let bot = store.mainBot {
            Button("Bot の利用許可…") { editBot(bot.id, .basics) }
              .mantaButtonStyle(.manta(.link))
          }
        }
        ForEach(linked) { account in
          if account.id != linked.first?.id { Hairline() }
          accountRow(account)
        }
        Hairline().padding(.bottom, 24)
      }
      RegisterAccount { _ in }
      if !unlinked.isEmpty {
        Hairline().padding(.vertical, 24)
        heading("Bot のログインを切り替える")
        Text("次の Bot は Mac のログインとは別の設定で動いています。上でアカウントを追加し、切り替え先を選んでください。")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted).lineSpacing(3)
          .fixedSize(horizontal: false, vertical: true).padding(.vertical, 12)
        ForEach(unlinked) { source in
          AccountTransferRow(source: source, targets: linked.filter { $0.provider == source.provider },
            users: store.botsUsing(source), select: { transfer = $0 }, remove: { removing = source })
        }
      }
    }
    .mantaDialog(item: $removing) { account in
      Self.removal(account, users: store.botsUsing(account),
        edit: { editBot($0, .basics) }, remove: { store.removeAccount(account) })
    }
    .mantaDialog(item: $transfer) { change in
      Self.confirmTransfer(change) { store.transferAccount(change) }
    }
  }

  static func removal(_ account: Account, users: [Bot], edit: @escaping (Bot.ID) -> Void,
                      remove: @escaping () -> Void) -> MantaDialog {
    if !users.isEmpty {
      return MantaDialog(title: "アカウントの登録解除", icon: "key", subject: account.label,
        message: "次の Bot の「基本」で利用許可を外して保存してください。",
        destinations: users.map { bot in .init(bot.name) { edit(bot.id) } }, cancel: "閉じる")
    }
    return MantaDialog(title: "登録を解除しますか？", icon: "key", subject: account.label,
      message: "このプロフィールから外します。CLI のログイン、設定、会話履歴は残ります。",
      confirm: .init("登録解除", destructive: true, perform: remove))
  }

  static func confirmTransfer(_ change: AccountTransfer, perform: @escaping () -> Void) -> MantaDialog {
    let names = change.users.map(\.name).joined(separator: "、")
    let sharing = change.target.link?.sharesOpenCode == true ? "OpenCode と設定・履歴を共有します。" : ""
    return MantaDialog(title: "ログインを切り替えますか？", icon: "arrow.left.arrow.right",
      subject: change.target.label,
      message: names + " の「" + change.source.name + "」への利用許可と割り当てを移し、元の登録を外します。"
        + sharing + "\n\n会話履歴は残ります。CLI セッションは新しくなり、利用先が変わる予約は一時停止します。",
      confirm: .init("切り替える", perform: perform))
  }

  private func heading(_ title: String) -> some View {
    Text(title).font(display.ui(17, .bold)).accessibilityAddTraits(.isHeader)
  }

  private func accountRow(_ account: Account) -> some View {
    let users = store.botsUsing(account).map(\.name)
    let subtitle = users.isEmpty ? "利用を許可した Bot はありません" : users.joined(separator: "、") + " に許可"
    return HStack(spacing: 13) {
      AgentIcon(provider: account.provider, size: 23)
        .frame(width: 38, height: 38).background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 10))
      VStack(alignment: .leading, spacing: 5) {
        Text(account.label).font(display.ui(14, .semibold))
          .lineLimit(1).truncationMode(.middle).help(account.label)
        Text(subtitle).font(display.ui(12)).foregroundStyle(Color.mantaMuted).lineLimit(1).help(subtitle)
        if store.executable(account.provider) == nil {
          Label("CLI がありません", systemImage: "exclamationmark.circle").foregroundStyle(Color.mantaWarning)
        } else if account.link?.sharesOpenCode == true {
          Text("OpenCode と設定・履歴を共有").font(display.ui(12)).foregroundStyle(display.accent.ink)
        }
      }.padding(.vertical, 12)
      Spacer(minLength: 0)
      Button("登録解除…") { removing = account }
        .mantaButtonStyle(.manta(.outline)).fixedSize()
        .accessibilityLabel(account.label + " の登録を解除")
    }.frame(minHeight: 75)
  }
}

private struct AccountTransferRow: View {
  @Environment(\.display) private var display
  let source: Account
  let targets: [Account]
  let users: [Bot]
  let select: (AccountTransfer) -> Void
  let remove: () -> Void
  @State private var selection = ""

  var body: some View {
    VStack(alignment: .leading, spacing: 9) {
      HStack {
        AgentIcon(provider: source.provider, size: 18)
        Text(source.provider.title).font(display.ui(15, .semibold)).help(source.name)
        Spacer()
        Button("登録解除…", action: remove).mantaButtonStyle(.manta(.link))
      }
      Text(users.map(\.name).joined(separator: "、")).font(display.ui(13))
      if targets.isEmpty {
        Text(source.provider.title + " のアカウントを追加してください。")
          .font(display.ui(13)).foregroundStyle(Color.mantaMuted)
      } else {
        HStack {
          ChoiceMenu(label: "切り替え先", selection: $selection,
            options: [.init("", "ログインを選択")] + targets.map(DropdownOption.account))
          let target = targets.first { $0.id == selection }
          Button("切り替え…") {
            if let target { select(AccountTransfer(source: source, target: target, users: users)) }
          }.mantaButtonStyle(.manta(.secondary)).disabled(target == nil)
        }
      }
    }.padding(.vertical, 12)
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
          Text("この Mac から追加").font(display.ui(13, .semibold))
        } else {
          Text("この Mac から追加").font(display.ui(17, .bold))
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
        Text("ログイン中の CLI から、このプロフィールで使うアカウントを選べます。")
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
          AgentIcon(provider: link.provider, size: 23)
            .frame(width: 38, height: 38).background(Color.mantaCard, in: RoundedRectangle(cornerRadius: 10))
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
