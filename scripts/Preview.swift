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
    let store = Store(home: home)
    try render(ContentView(), store, "empty", 1060, 680)
    try render(NewBotView(), store, "first", 500, 460)
    let personal = Account(provider: .codex, name: "personal")
    let work = Account(provider: .claude, name: "work")
    let choice = Choice(accountID: personal.id)
    let bot = Bot(id: "demo", name: "ヤッチョ", allowed: [personal.id, work.id], main: choice)
    let projects = ["manta-web", "manta-api"].map { Project(path: "/Projects/" + $0) }
    store.library = Library(
      bots: [
        bot, Bot(id: "mina", name: "ミナ", allowed: [work.id], main: Choice(accountID: work.id)),
        Bot(id: "sora", name: "ソラ"),
      ], accounts: [personal, work], projects: projects)
    store.selected = bot.id
    try render(NewBotView(), store, "new-bot", 500, 400)
    try render(SettingsView(), store, "settings", 760, 600)
    store.settingsPage = .accounts
    try render(SettingsView(), store, "accounts", 760, 600)
    store.settingsPage = .projects
    try render(SettingsView(), store, "projects", 760, 600)
    store.settingsPage = .bot
    try render(ContentView(), store, "ready", 1100, 720)
    let history = try store.history(bot.id)
    try history.saveSoul("開発の相棒。判断の理由を伝え、作業が終わったら結果を報告する。")
    try history.remember("週次報告は金曜日にまとめる。変更点と次の予定を先に書く。\nコードレビューは日本語で、コミットメッセージは英語で書く。")
    store.refreshNotes()
    try store.record(bot.id, "user", "ログイン画面のエラー表示、Web と API の両方を直しておいて。前に決めた文言でお願い。")
    try store.record(
      bot.id, "assistant", "前回決めた「メールアドレスまたはパスワードが違います」に統一します。Web と API を並行して進めますね。",
      source: store.messages.first?.id)
    let web = Job(
      botID: bot.id, project: projects[0], choice: choice, prompt: "Web のエラー表示を修正", status: "実行中",
      log: "LoginForm.tsx を編集\n開始  npm test", path: "/Projects/manta-web")
    let api = Job(
      botID: bot.id, project: projects[1], choice: choice, prompt: "API のエラー応答を統一", status: "完了",
      log: "検証済み", session: "sample")
    store.library.jobs = [web, api]
    try store.record(bot.id, "assistant", "API のテストは **すべて通りました**。\nいま Web 側で、入力し直したときの表示を確認しています。")
    try render(ContentView(), store, "conversation", 1280, 820)
    try render(ContentView(), store, "compact", 860, 600, dark: true)
    try render(MemoryPanel(bot: bot), store, "memory", 332, 680)
    store.pending = [
      Approval(
        botID: bot.id, jobID: web.id, detail: "npm test -- LoginForm", options: ["今回のみ許可", "拒否"],
        reply: { _ in })
    ]
    store.library.jobs[0].status = "承認待ち"
    try render(ContentView(), store, "approval", 1280, 820)
    _ = store.scheduler.save(
      Automation(
        botID: bot.id, name: "週次報告", prompt: "今週の変更点と来週の予定をまとめて", project: projects[0],
        recurrence: .weekly))
    try render(
      AutomationPanel(scheduler: store.scheduler, botID: bot.id), store, "schedules", 332, 680)
  }

  static func render<V: View>(
    _ view: V, _ store: Store, _ name: String, _ width: CGFloat, _ height: CGFloat,
    dark: Bool = false
  ) throws {
    let names = CommandLine.arguments.dropFirst()
    guard names.isEmpty || names.contains(name) else { return }
    let frame = NSRect(x: 0, y: 0, width: width, height: height)
    let content = view.environmentObject(store).tint(.mantaAccent)
      .frame(width: width, height: height).background(Color(nsColor: .windowBackgroundColor))
      .environment(\.locale, Locale(identifier: "ja_JP"))
      .environment(\.colorScheme, dark ? .dark : .light)
    let host = NSHostingView(rootView: content)
    let window = NSWindow(
      contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
    window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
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
