import AppKit
import SwiftUI

// Separate entry point for static exports. No app delegate, timers, or input events.
@main @MainActor
enum Preview {
  static let output = URL(fileURLWithPath: ".build/previews", isDirectory: true)
  static func main() throws {
    NSApplication.shared.setActivationPolicy(.prohibited)
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home, executable: { _ in URL(fileURLWithPath: "/example/agent") })
    try render(ContentView(), store, "empty", 1060, 680)
    try render(NewBotView(), store, "first", 500, 460)
    try render(SettingsView(), store, "settings-empty", 760, 540)
    store.settingsPage = .accounts
    try render(SettingsView(), store, "accounts-empty", 760, 540)
    store.settingsPage = .projects
    try render(SettingsView(), store, "projects-empty", 760, 540, dark: true)
    store.settingsPage = .bot
    let personal = Account(provider: .codex, name: "personal")
    let work = Account(provider: .claude, name: "work")
    let choice = Choice(accountID: personal.id)
    let bot = Bot(id: "demo", name: "ヤッチョ", allowed: [personal.id], main: choice)
    let projects = ["manta-web", "manta-api"].map { Project(path: "/Projects/" + $0) }
    store.library = Library(
      bots: [
        bot, Bot(id: "mina", name: "ミナ", allowed: [work.id], main: Choice(accountID: work.id)),
        Bot(id: "sora", name: "ソラ", allowed: [work.id], main: Choice(accountID: work.id)),
        Bot(id: "haru", name: "ハル", allowed: [personal.id], main: choice),
      ], accounts: [personal, work], projects: projects)
    store.selected = bot.id
    try render(NewBotView(), store, "new-bot", 500, 390)
    try render(NewBotView(name: "ヤッチョ", accountID: personal.id), store, "new-bot-filled", 500, 390)
    try render(
      RegisterAccount(name: "personal", added: { _ in }).padding(20), store, "account-duplicate",
      565, 170)
    try render(
      RegisterAccount(name: "日本語", added: { _ in }).padding(20), store, "account-invalid", 565, 185)
    try render(
      FontList(placeholder: "システム等幅", name: .constant("Menlo"), monospaced: true), store, "fonts",
      315, 335)
    try render(SettingsView(), store, "settings", 760, 604)
    store.settingsPage = .accounts
    try render(SettingsView(), store, "accounts", 760, 604)
    store.settingsPage = .projects
    try render(SettingsView(), store, "projects", 760, 604)
    store.settingsPage = .appearance
    try render(SettingsView(), store, "appearance", 760, 604)
    try render(SettingsView(appearanceTab: .conversation), store, "appearance-chat", 760, 604)
    var colors = DisplayPreferences()
    colors.sidebar = .tinted
    store.setAppearance(colors)
    try render(SettingsView(appearanceTab: .sidebar), store, "appearance-sidebar", 760, 604)
    colors.theme = .dark
    colors.accent = .violet
    colors.uiScale = 120
    colors.fontSize = 28
    colors.codeSize = 24
    store.setAppearance(colors)
    try render(SettingsView(), store, "appearance-dark", 760, 604)
    try render(SettingsView(appearanceTab: .conversation), store, "appearance-chat-dark", 760, 540)
    try render(SettingsView(appearanceTab: .sidebar), store, "appearance-sidebar-dark", 760, 604)
    let missing = Store(home: home.appendingPathComponent("no-cli"), executable: { _ in nil })
    let long = Account(
      provider: .claude, name: "designer-north-america-business-development-apps-operations")
    let longName = String(repeating: "プロジェクト管理と開発", count: 5)
    let longBot = Bot(
      id: "long", name: longName, allowed: [long.id, personal.id],
      main: Choice(accountID: long.id, mode: "bypassPermissions"), worker: choice)
    missing.library = Library(
      bots: [longBot], accounts: [long, personal, work],
      projects: [Project(path: "/Projects/" + longName + "/" + longName)])
    missing.selected = longBot.id
    missing.setAppearance(colors)
    try render(SettingsView(), missing, "settings-long", 760, 604)
    missing.settingsPage = .accounts
    try render(SettingsView(), missing, "accounts-missing", 760, 604)
    missing.settingsPage = .projects
    try render(SettingsView(), missing, "projects-long", 760, 604)
    try render(NewBotView(name: longName, accountID: long.id), missing, "new-bot-missing", 500, 450)
    store.setAppearance(DisplayPreferences())
    store.settingsPage = .bot
    store.latest = ["mina": "週次レポートを作成しました", "sora": "資料を保存しました", "haru": "おはようございます"]
    try render(ContentView(), store, "ready", 1100, 720)
    let history = try store.history(bot.id)
    try history.saveSoul("開発の相棒。判断の理由を伝え、作業が終わったら結果を報告する。")
    let decision = Message(
      date: Date().addingTimeInterval(-86400), role: "user", text: "集計が木曜なので週次報告は金曜に。")
    try history.append(decision)
    try history.remember("週次報告は金曜日にまとめる。変更点と次の予定を先に書く。", source: decision.id)
    try history.remember("コードレビューは日本語で、コミットメッセージは英語で書く。")
    store.refreshNotes()
    try store.record(bot.id, "user", "ログイン画面のエラー表示、Web と API の両方を直しておいて。前に決めた文言でお願い。")
    try store.record(
      bot.id, "assistant", "前回決めた「メールアドレスまたはパスワードが違います」に統一します。Web と API を並行して進めますね。",
      source: store.messages.first?.id)
    let web = Job(
      botID: bot.id, project: projects[0], choice: choice, prompt: "Web のエラー表示を修正", status: "実行中",
      startedAt: Date().addingTimeInterval(-378),
      log: "LoginForm.tsx を編集\n開始  npm test", path: "/Projects/manta-web")
    let api = Job(
      botID: bot.id, project: projects[1], choice: choice, prompt: "API のエラー応答を統一", status: "完了",
      log: "検証済み", session: "sample")
    store.library.jobs = [web, api]
    try store.record(bot.id, "assistant", "API のテストは **すべて通りました**。\nいま Web 側で、入力し直したときの表示を確認しています。")
    try render(ContentView(), store, "conversation", 1280, 820)
    try render(ContentView(), store, "compact", 860, 600, dark: true)
    store.draft = "修正後の画面と API の返り値も確認して、差分をまとめてください。"
    store.selectedProjects = Set(projects.map(\.path))
    try render(ContentView(), store, "dispatch", 1060, 690)
    store.draft = ""
    store.selectedProjects = []
    try render(MemoryPanel(bot: bot), store, "memory", 332, 680)
    store.pending = [
      Approval(
        botID: bot.id, jobID: web.id, detail: "npm test -- LoginForm", options: ["今回のみ許可", "拒否"],
        reply: { _ in })
    ]
    store.library.jobs[0].status = "承認待ち"
    try render(ContentView(), store, "approval", 1280, 820)
    try render(ContentView(), store, "approval-compact", 860, 600, dark: true)
    _ = store.scheduler.save(
      Automation(
        botID: bot.id, name: "週次報告", prompt: "今週の変更点と来週の予定をまとめて", project: projects[0],
        recurrence: .weekly))
    try render(
      AutomationPanel(scheduler: store.scheduler, botID: bot.id), store, "schedules", 332, 680)
    try render(
      AutomationEditor(value: store.scheduler.automations[0], scheduler: store.scheduler),
      store, "edit-schedule", 535, 510)
    store.pending = []
    store.library.jobs[0].status = "実行中"
    store.reveal(decision.id)
    try render(ContentView(detail: .memory), store, "source", 1280, 820)
    store.restoreRecent()
    try store.record(
      bot.id, "assistant",
      "## 実行結果\n\n- **12 件**のテストが成功\n- 変更したファイルは `LoginForm.tsx` です。\n\n```sh\nnpm test -- LoginForm\n```"
    )
    try render(ContentView(), store, "code", 1100, 740)
    try store.record(bot.id, "system", "manta-api · 完了\n**テスト 12 件が成功**。認証エラーの文言を統一しました。")
    try render(ContentView(), store, "report", 1080, 700)
    store.setAppearance(colors)
    try render(ContentView(), store, "large-compact", 860, 600)
    colors.appFont = "Hiragino Sans"
    colors.font = "Hiragino Mincho ProN"
    colors.codeFont = "Menlo"
    colors.fontSize = 19
    colors.codeSize = 16
    colors.width = .wide
    colors.sidebarColor = .violet
    colors.sidebarWidth = 320
    colors.showsTitle = false
    colors.showsStatus = false
    colors.lineHeight = 180
    colors.contrast = 125
    colors.spacing = .compact
    store.setAppearance(colors)
    try render(ContentView(), store, "personalized", 1560, 930)
    colors.width = .full
    store.setAppearance(colors)
    store.library.jobs = []
    try render(ContentView(), store, "full-width", 1560, 930)
  }

  static func render<V: View>(
    _ view: V, _ store: Store, _ name: String, _ width: CGFloat, _ height: CGFloat,
    dark: Bool = false
  ) throws {
    let names = CommandLine.arguments.dropFirst()
    guard names.isEmpty || names.contains(name) else { return }
    let frame = NSRect(x: 0, y: 0, width: width, height: height)
    let content = view.environmentObject(store).mantaStyle(store.appearance)
      .frame(width: width, height: height).background(Color(nsColor: .windowBackgroundColor))
      .environment(\.locale, Locale(identifier: "ja_JP"))
      .environment(\.colorScheme, store.appearance.scheme ?? (dark ? .dark : .light))
    let host = NSHostingView(rootView: content)
    let window = NSWindow(
      contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
    window.appearance = NSAppearance(
      named: (store.appearance.scheme == .dark || (store.appearance.scheme == nil && dark))
        ? .darkAqua : .aqua)
    window.contentView = host
    host.frame = frame
    host.layoutSubtreeIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.08))
    host.layoutSubtreeIfNeeded()
    guard
      let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: Int(width), pixelsHigh: Int(height), bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)
    else { throw MantaError("Preview bitmap failed") }
    host.cacheDisplay(in: frame, to: bitmap)
    guard let data = bitmap.representation(using: .png, properties: [:]) else {
      throw MantaError("PNG export failed")
    }
    let url = output.appendingPathComponent(name + ".png")
    try data.write(to: url)
    print(url.path)
  }
}
