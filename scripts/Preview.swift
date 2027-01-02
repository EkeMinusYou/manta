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
    try workday(home: home.appendingPathComponent("workday"))
    let store = Store(home: home, executable: { _ in URL(fileURLWithPath: "/example/agent") })
    try render(ContentView(), store, "empty", 1060, 680)
    try render(NewBotView(), store, "first", 500, 510)
    try render(SettingsView(), store, "settings-empty", 860, 600)
    try render(WorkRequest(), store, "picker-empty", 500, 250)
    let offline = Store(home: home.appendingPathComponent("offline"), executable: { _ in nil })
    offline.library.bots = [Bot(id: "offline", name: "ミナ")]
    offline.library.mainBotID = "offline"
    let badFile = offline.folder("offline").appendingPathComponent("manta-history.sqlite3")
    try FileManager.default.createDirectory(at: badFile, withIntermediateDirectories: true)
    offline.selected = "offline"
    try render(TimelineSearch(query: "テスト"), offline, "search-error", 620, 502)
    store.settingsPage = .accounts
    try render(SettingsView(), store, "accounts-empty", 860, 600)
    store.settingsPage = .projects
    try render(SettingsView(), store, "projects-empty", 860, 600, dark: true)
    store.settingsPage = .bot
    let personal = Account(provider: .codex, name: "personal")
    let work = Account(provider: .claude, name: "work")
    let choice = Choice(accountID: personal.id)
    let projects = ["manta-web", "manta-api"].map { Project(path: "/Projects/" + $0) }
    let bot = Bot(id: "demo", name: "ヤッチョ", allowed: [personal.id], main: choice,
                  projectIDs: projects.map(\.id))
    store.library = Library(
      bots: [
        bot, Bot(id: "mina", name: "ミナ", allowed: [work.id], main: Choice(accountID: work.id)),
        Bot(id: "sora", name: "ソラ", allowed: [work.id], main: Choice(accountID: work.id)),
        Bot(id: "haru", name: "ハル", allowed: [personal.id], main: choice),
      ], accounts: [personal, work], projects: projects, mainBotID: bot.id)
    let levels = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"]
    let exampleModels = ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-astra",
                         "gpt-6-sol", "gpt-6-luna", "gpt-5.6-luna", "gpt-5.5"].map {
      AgentModel(id: $0, title: $0.uppercased(), isDefault: $0 == "gpt-6.3-astra",
                 efforts: $0 == "gpt-6.3-astra" ? levels : Array(levels.prefix(5)))
    }
    let exampleChoice = Choice(accountID: personal.id, model: "gpt-6.2-sol", effort: "high")
    let agy = Account(provider: .agy, name: "personal@example.com")
    let agyModels = [
      ("gemini-4-neon", "Gemini Neon"), ("gemini-4-carbon", "Gemini Carbon"),
      ("gemini-helium", "Gemini Helium"), ("gemini-4-hydrogen", "Gemini Hydrogen"),
      ("gemini-pro-orchestrator-neon", "Orchestrator (Neon)"), ("gemini-pro-orchestrator", "Orchestrator"),
      ("claude-opus-5-5", "Claude Opus 5.5"), ("claude-sonnet-5-5", "Claude Sonnet 5.5")
    ].map { AgentModel(id: $0.0, title: $0.1, efforts: $0.0.contains("orchestrator") ? [] : ["low", "high"]) }
    let full = AgentMenuPlacement().size
    let compact = CGSize(width: 390, height: 412)
    for (name, size) in [("model-picker", full), ("model-picker-compact", compact)] {
      try render(AgentOptions(role: .conversation, current: Choice(accountID: agy.id), accounts: [personal, agy],
                              size: size, preview: agyModels, select: { _ in }), store, name,
                 size.width, size.height, dark: size == full)
    }
    let astra = Choice(accountID: personal.id, model: "gpt-6.3-astra", effort: "high")
    try render(AgentOptions(role: .conversation, current: astra, accounts: [personal, work],
                            preview: exampleModels, previewEffort: astra.model, select: { _ in }), store,
               "effort-picker", full.width, full.height, dark: true)
    try render(HStack(spacing: 18) {
      ForEach(Provider.allCases) { provider in AgentIcon(provider: provider, size: 24) }
    }, store, "agent-icons", 210, 64)
    try render(AgentOptions(role: .worker, current: exampleChoice, accounts: [personal], fixedAccount: true,
                            preview: exampleModels, select: { _ in }), store, "worker-picker", full.width, full.height)
    try profileExamples(home: home.appendingPathComponent("profile"), bot: bot, account: personal)
    try teamExamples(home: home.appendingPathComponent("team"))
    store.selected = bot.id
    try codeExamples(home: home.appendingPathComponent("code"), bot: bot, account: personal)
    let now = Date()
    let sampleTokens = UsageTokens(
      input: 2_840, output: 310, cacheRead: 1_024, contextUsed: 3_150, contextLimit: 128_000)
    let limits = [
      UsageWindow(
        id: "short", label: "5時間", usedPercent: 32, resetsAt: now.addingTimeInterval(12_000)),
      UsageWindow(
        id: "week", label: "週間", usedPercent: 18, resetsAt: now.addingTimeInterval(240_000)),
    ]
    store.usage.receive(
      UsageReading(windows: limits, plan: "pro", tokens: sampleTokens), accountID: personal.id,
      botID: bot.id, jobID: nil)
    try render(
      UsageDetails(usage: store.usage, accountID: personal.id), store, "usage-detail", 400, 452)
    try render(NewBotView(), store, "new-bot", 500, 390)
    try render(NewBotView(name: "ヤッチョ", accountID: personal.id), store, "new-bot-filled", 500, 390)
    try render(RegisterAccount(added: { _ in }).padding(20), store, "account-discovery", 565, 370)
    try render(
      FontList(placeholder: "システム等幅", name: .constant("Menlo"), monospaced: true), store, "fonts",
      315, 336)
    try dropdowns(store, projects: projects)
    try settingsVariants(store, projects: projects)
    store.settingsPage = .accounts
    let existingAccount = store.library.accounts[1]
    store.library.accounts[1].link = CLILink(
      provider: .claude, directory: URL(fileURLWithPath: "/example/.claude"),
      subject: "2", label: "personal@example.com")
    try render(SettingsView(), store, "accounts", 1120, 740)
    try render(SettingsView(), store, "accounts-compact", 860, 600, dark: true)
    let registered = store.library.accounts[1]
    let allowed = store.botsUsing(registered)
    let blocked = AccountSettings.removal(registered, users: allowed, edit: { _ in }, remove: {})
    let free = AccountSettings.removal(registered, users: [], edit: { _ in }, remove: {})
    let codex = CLILink(provider: .codex, directory: URL(fileURLWithPath: "/example/.codex"),
                        subject: "1", label: "work@example.com").account()
    let change = AccountTransfer(source: personal, target: codex, users: store.botsUsing(personal))
    let transfer = AccountSettings.confirmTransfer(change) {}
    try render(MantaDialogView(dialog: blocked, finish: { _ in }), store, "account-blocked", 480, 358, dark: true)
    try render(MantaDialogView(dialog: free, finish: { _ in }), store, "account-remove", 480, 268)
    try render(MantaDialogView(dialog: transfer, finish: { _ in }), store, "account-transfer", 480, 345, dark: true)
    store.library.accounts.append(codex)
    try render(SettingsView(), store, "accounts-transfer", 860, 940, dark: true)
    store.library.accounts.removeLast()
    store.library.accounts[1] = existingAccount
    store.settingsPage = .projects
    try render(SettingsView(), store, "projects", 1120, 740)
    store.settingsPage = .appearance
    try render(SettingsView(), store, "appearance", 1120, 740)
    let beforeZoom = store.appearance
    store.zoom(.increase)
    try render(SettingsView(), store, "zoom-settings", 1280, 900)
    try render(SettingsView(), store, "zoom-settings-compact", 860, 600, dark: true)
    store.setAppearance(beforeZoom)
    try render(SettingsView(appearanceTab: .conversation), store, "appearance-chat", 1120, 740)
    var colors = DisplayPreferences()
    try render(SettingsView(appearanceTab: .sidebar), store, "sidebar-standard", 1120, 740)
    for (name, width, saved) in [("compact", 860, 400), ("wide", 1280, 320)] {
      var resized = colors
      resized.sidebarWidth = saved
      store.setAppearance(resized)
      try render(ContentView(), store, "sync-chat-" + name, CGFloat(width), 740, dark: width < 1000)
      try render(SettingsView(appearanceTab: .sidebar), store, "sync-settings-" + name, CGFloat(width), 740, dark: width < 1000)
    }
    colors.sidebar = .translucent
    colors.material = .menu
    store.setAppearance(colors)
    try render(SettingsView(appearanceTab: .sidebar), store, "sidebar-material", 1120, 740)
    try render(ContentView(), store, "translucent", 1100, 720)
    colors.reduceEffects = true
    store.setAppearance(colors)
    try render(
      SettingsView(appearanceTab: .sidebar), store, "sidebar-reduced", 860, 600, dark: true)
    try render(ContentView(), store, "translucent-reduced", 860, 600, dark: true)
    colors = DisplayPreferences()
    colors.sidebar = .tinted
    store.setAppearance(colors)
    try render(SettingsView(appearanceTab: .sidebar), store, "appearance-sidebar", 1120, 740)
    colors.theme = .dark
    colors.accent = .violet
    colors.uiScale = 120
    colors.fontSize = 28
    colors.codeSize = 24
    store.setAppearance(colors)
    try render(SettingsView(), store, "appearance-dark", 860, 600)
    try render(SettingsView(appearanceTab: .conversation), store, "appearance-chat-dark", 860, 600)
    try render(SettingsView(appearanceTab: .sidebar), store, "appearance-sidebar-dark", 860, 600)
    var narrow = colors
    narrow.sidebarWidth = 200
    narrow.sidebarStrength = 30
    narrow.sidebarColor = .rose
    store.setAppearance(narrow)
    try render(SettingsView(appearanceTab: .sidebar), store, "sidebar-min", 860, 600)
    try render(ContentView(), store, "sidebar-min-window", 860, 600)
    let missing = Store(home: home.appendingPathComponent("no-cli"), executable: { _ in nil })
    let long = Account(
      provider: .claude, name: "designer-north-america-business-development-apps-operations")
    let longName = String(repeating: "プロジェクト管理と開発", count: 5)
    let longBot = Bot(
      id: "long", name: longName, allowed: [long.id, personal.id],
      main: Choice(accountID: long.id, mode: "bypassPermissions"), worker: choice)
    missing.library = Library(
      bots: [longBot], accounts: [long, personal, work],
      projects: [Project(path: "/Projects/" + longName + "/" + longName)], mainBotID: longBot.id)
    missing.selected = longBot.id
    missing.library.bots[0].projectIDs = missing.projects.map(\.id)
    missing.setAppearance(colors)
    try render(SettingsView(), missing, "settings-long", 860, 600)
    missing.settingsPage = .accounts
    try render(SettingsView(), missing, "accounts-missing", 860, 600)
    missing.settingsPage = .projects
    try render(SettingsView(), missing, "projects-long", 860, 600)
    try render(WorkRequest(), missing, "picker-long", 500, 528)
    try render(NewBotView(name: longName, accountID: long.id), missing, "new-bot-missing", 500, 450)
    store.setAppearance(DisplayPreferences())
    store.settingsPage = .bot
    store.latest = ["mina": "週次レポートを作成しました", "sora": "資料を保存しました", "haru": "おはようございます"]
    try render(ContentView(), store, "ready", 1100, 720)
    try render(ContentView(detail: .memory), store, "memory-empty", 860, 600)
    let history = try store.history(bot.id)
    try history.saveSoul("開発の相棒。判断の理由を伝え、\n作業が終わったら結果を報告する。")
    let today = Calendar.current.startOfDay(for: Date())
    let review = Message(
      date: today.addingTimeInterval(-13 * 86400 + 36000), role: "user",
      text: "レビューコメントは日本語で、コミットメッセージは英語で書いて。")
    try history.append(review)
    let wording = Message(
      date: today.addingTimeInterval(-2 * 86400 + 37440), role: "user",
      text: "認証エラーにメールとパスワードのどちらが違うか書かないで。")
    try history.append(wording)
    try history.remember("認証エラーでは、メールアドレスとパスワードのどちらが違うかを伏せる。", source: wording.id)
    let reason = Message(
      date: today.addingTimeInterval(-7 * 86400 + 35000), role: "user", text: "集計は木曜に終わります。")
    try history.append(reason)
    let decision = Message(
      date: today.addingTimeInterval(-7 * 86400 + 36000), role: "user", text: "週次報告は金曜に。")
    try history.append(decision)
    let dateFormat = DateFormatter()
    dateFormat.dateFormat = "yyyy-MM-dd"
    let weekly = "週次報告は金曜日にまとめる。"
    var initial = try MemoryContext(history.memorySnapshot())
    initial.visible.insert(reason.id)
    try history.learn([Directive(remember: weekly, topic: "週報", reason: reason.id)],
                      requestID: decision.id, context: initial)
    let temporary = Message(date: today, role: "user", text: "今週だけ木曜にして。")
    try history.append(temporary)
    var context = try MemoryContext(history.memorySnapshot())
    context.prepare(request: temporary.text, projects: [])
    try history.learn([Directive(remember: "週次報告は木曜日にまとめる。", replace: weekly,
        starts: dateFormat.string(from: today), until: dateFormat.string(from: today.addingTimeInterval(7 * 86400)))],
        requestID: temporary.id, context: context)
    try history.remember("レビューコメントは日本語で、コミットメッセージは英語で書く。", source: review.id)
    store.library.upkeep[bot.id] = "今日 3:00　重複した記憶を 2 件まとめました。"
    store.refreshNotes()
    let request = Message(
      date: today.addingTimeInterval(10 * 3600 + 24 * 60), role: "user",
      text: "ログイン画面のエラー表示、Web と API の両方を直しておいて。前に決めた文言でお願い。")
    let reply = Message(
      date: request.date.addingTimeInterval(60), role: "assistant",
      text: "前回決めた「メールアドレスまたはパスワードが違います」に統一します。Web と API を並行して進めますね。",
      sourceID: wording.id)
    let report = Message(
      date: reply.date.addingTimeInterval(360), role: "assistant",
      text: "API のテストは **すべて通りました**。\nいま Web 側で、入力し直したときの表示を確認しています。")
    for message in [request, reply, report] { try history.append(message) }
    store.messages = [request, reply, report]
    try render(ContentView(), store, "wide-dark", 1920, 1080, dark: true)
    let excerpt = "Web と API を並行して進めますね。"
    store.replyTo(reply, selection: excerpt)
    store.draft = "先に API だけ確認してください。"
    try render(
      ConversationComposer(bot: bot).background(Color.mantaSurface), store, "quote", 700, 148)
    try render(ContentView(), store, "quote-compact", 860, 600, dark: true)
    store.messages.append(Message(
      date: report.date.addingTimeInterval(60), role: "user", text: store.draft,
      sourceID: reply.id, quote: excerpt))
    store.reply = nil
    store.draft = ""
    try render(ContentView(), store, "reply", 1280, 820)
    store.messages = [request, reply, report]
    let handoff = Message(
      date: report.date.addingTimeInterval(120), role: "user",
      text: """
        次のリリースに向けて、ログイン画面の修正内容をサポートチームにも共有したい。前回の記録を踏まえて、確認できたことと今後の作業を分けて書いてください。

        認証に失敗したときは、入力したメールアドレスが登録済みかどうかを第三者が判別できない表現に揃えます。モバイル版も同じ方針です。利用者が再入力するときに迷わないように、エラー文の直後にパスワード再設定へのリンクが必要かも検討してください。

        Web ではキーボードだけでフォームに戻れること、画面を拡大しても入力欄とボタンが重ならないこと、同じエラーが続いてもメッセージが重複しないことを確認してください。API はエラー応答の形式を変えず、文言の変更だけで対応できるかを調べてください。
        """)
    store.messages += [
      handoff,
      Message(
        date: handoff.date.addingTimeInterval(60), role: "assistant",
        text: """
          ## サポートチームへの共有案
          ログインできない場合は、メールアドレスとパスワードの両方を確認するよう案内します。どちらが間違っているかは表示しません。

          - **確認済み**　Web と API のエラー文を統一しました。API の応答形式は変わりません。
          - **確認中**　再入力時のフォーカスと拡大時の表示、モバイル版の文言を確認しています。
          """),
    ]
    try render(ContentView(), store, "wide-message", 1920, 1080, dark: true)
    try render(ContentView(), store, "wide-monitor", 2980, 2110, dark: true)
    try render(ContentView(), store, "compact-message", 860, 600)
    try usageVariants(
      store, bot: bot, personal: personal, work: work, limits: limits, tokens: sampleTokens)
    var fixed = DisplayPreferences()
    fixed.width = .narrow
    store.setAppearance(fixed)
    try render(ContentView(), store, "narrow-column", 1920, 1080, dark: true)
    for position in [36, 72, 108] {
      store.setReadingWidth(.init(position: position))
      try render(ContentView(), store, "width-\(position)", 1920, 1080, dark: true)
    }
    store.setReadingWidth(.init(position: 72))
    store.viewport.width = 1680
    let children = [NativeChild(id: "a", name: "仕様の調査", state: .completed, tokens: 1260),
                    NativeChild(id: "b", name: "テストの確認", activity: "ファイルを確認中")]
    let childView = ChildProgress(rows: children, expanded: true).padding(16).background(Color.mantaSurface)
    try render(childView, store, "child-progress", 540, 240)
    try render(childView, store, "child-compact", 288, 280, dark: true)
    let focusSample = HStack(spacing: 34) {
      ForEach([false, true], id: \.self) { keyboard in
        Button {} label: { Image(systemName: "xmark") }
          .mantaButtonStyle(PanelButton())
          .overlay { if keyboard { ButtonFocusRing() } }
      }
    }.frame(width: 168, height: 70).background(Color.mantaSurface)
    try render(focusSample, store, "focus-light", 168, 70)
    try render(focusSample, store, "focus-dark", 168, 70, dark: true)
    try render(ReadingWidthPopover(), store, "reading-width", 356, 146)
    try render(ContentView(), store, "width-monitor", 2980, 1400, dark: true)
    var split = store.appearance
    split.inspectorWidth = 660
    split.sidebarWidth = 400
    store.setAppearance(split)
    try render(ContentView(detail: .memory), store, "panels-wide", 1780, 860)
    split.uiScale = 120
    store.setAppearance(split)
    try render(ContentView(detail: .memory), store, "panels-medium", 1080, 700)
    try render(ContentView(detail: .memory), store, "panels-compact", 860, 600)
    store.viewport.width = 500
    try render(ReadingWidthPopover(), store, "reading-width-short", 356, 192, dark: true)
    store.setAppearance(DisplayPreferences())
    let log = Message(
      role: "user",
      text: "次の検証ログを見て、修正が必要なところを教えてください。\n"
        + (1...95).map { index in
          "case \(index)   LoginForm — エラー時の再入力とパスワード再設定リンクを確認"
        }.joined(separator: "\n"))
    store.messages += [
      log,
      Message(role: "assistant", text: "確認しました。再入力時のフォーカスを修正し、リンクの位置はそのままにします。"),
    ]
    try render(ContentView(), store, "long-paste", 1440, 900)
    try render(ContentView(), store, "long-paste-compact", 860, 600, dark: true)
    try render(
      UserMessageBubble(text: log.text, isSource: false,
                        attachmentDirectory: .init(profile: store.home, bot: store.folder(store.selected)),
                        onQuote: { _ in }, reveal: {})
        .background(Color.mantaSurface),
      store, "folded-log", 568, 303)
    store.sourceMessageID = log.id
    try render(ContentView(), store, "long-source", 1440, 900)
    store.sourceMessageID = nil
    store.messages = [request, reply, report]
    let web = Job(
      botID: bot.id, project: projects[0], choice: choice, prompt: "Web のエラー表示を修正", status: "実行中",
      startedAt: Date().addingTimeInterval(-378),
      log: "LoginForm.tsx を編集\n開始  npm test", path: "/Projects/manta-web", originMessageID: reply.id
    )
    let api = Job(
      botID: bot.id, project: projects[1], choice: choice, prompt: "API のエラー応答を統一", status: "完了",
      log: "検証済み", session: "sample", originMessageID: reply.id)
    let older = Job(
      botID: bot.id, project: projects[0], choice: choice, prompt: "リリースノートの確認", status: "完了",
      finishedAt: today.addingTimeInterval(-86400), log: "変更点を確認しました。")
    store.library.jobs = [web, api, older]
    var turn = Turn(botID: bot.id, jobID: web.id, scheduled: nil)
    turn.recordToolActivity("completed  ログイン画面を確認")
    turn.recordToolActivity("completed  LoginForm.tsx を編集")
    turn.recordToolActivity("開始  表示テストを実行中")
    store.turns[web.id] = turn
    try render(ContentView(), store, "conversation", 1280, 820)
    let original = store.library
    store.library.bots[0].allowed.append(work.id)
    store.library.bots[0].main = exampleChoice
    store.library.bots[0].worker = Choice(accountID: work.id, model: "claude-sonnet-4-6", effort: "xhigh")
    try render(ContentView(), store, "agent-compact", 860, 600, dark: true)
    var task = Job(botID: bot.id, project: projects[0], choice: store.library.bots[0].workerChoice,
                   prompt: "入力中の表示を確認して、テストを追加してください。")
    task.workerDecision = WorkerDecision(reason: "画面の挙動とテストをまとめて確認できるため。", rule: "表示の不具合は再現テストを追加できる担当に任せる。")
    store.library.bots[0].worker = Choice()
    try render(WorkRequest(request: "画面の挙動を確認して", selected: [projects[0].id]), store, "agent-task", 500, 558)
    let proposal = Approval(botID: bot.id, detail: "テスト", options: ["タスク開始", "拒否"], action: .worker(task))
    let savedPending = store.pending
    store.pending = [proposal]
    try render(TaskProposalEditor(first: proposal), store, "agent-proposal", 520, 468)
    try render(ContentView(), store, "agent-reason", 860, 600, dark: true)
    store.pending = savedPending
    store.library = original
    try render(ContentView(), store, "compact", 860, 600, dark: true)
    try render(
      ContentView(detail: .work, focusedJobID: web.id), store, "work-log", 1280, 920, dark: true)
    try render(
      WorkerInstruction(job: web, instruction: "登録画面も同じ文言に揃えてください。"),
      store, "follow-up", 465, 375)
    store.draft = "修正後の画面と API の返り値も確認して、差分をまとめてください。"
    try render(ContentView(), store, "dispatch", 1060, 690)
    try render(WorkRequest(request: store.draft, selected: Set(projects.map(\.id))),
               store, "picker", 500, 558)
    store.draft = ""
    try render(ContentView(detail: .memory), store, "memory", 1280, 856)
    try render(ContentView(detail: .memory), store, "memory-compact", 860, 600, dark: true)
    let originalSections = store.memorySections
    let originalSoul = store.soul
    store.soul = ""
    store.memorySections = Array(originalSections.dropFirst())
    try render(ContentView(detail: .memory), store, "memory-period-compact", 860, 730, dark: true)
    store.memorySections = originalSections
    store.soul = originalSoul
    try render(
      NoteEditor(target: .soul, initial: store.soul), store, "edit-soul", 580, 470, dark: true)
    try render(NoteEditor(target: .memory, initial: store.memory), store, "edit-memory", 580, 470)
    try render(NoteEditor(target: .memory, initial: "- 変更前の記憶"), store, "memory-stale", 580, 470)
    try render(
      NoteEditor(target: .item(store.memorySections[1]), initial: store.memory),
      store, "edit-note", 520, 286)
    try render(
      NoteEditor(target: .append, initial: store.memory), store, "add-note", 520, 286, dark: true)
    store.pending = [
      Approval(
        botID: bot.id, jobID: web.id, detail: #"{"command":"npm test -- LoginForm"}"#,
        options: ["今回のみ許可", "拒否"],
        action: .permission(key: web.id, nonce: "preview", reply: { _ in }))
    ]
    store.library.jobs[0].status = "承認待ち"
    try render(ContentView(), store, "approval", 1280, 820)
    try render(ContentView(), store, "wide-approval", 1920, 1080, dark: true)
    try render(ContentView(), store, "approval-compact", 860, 600, dark: true)
    try render(
      VStack(spacing: 0) {
        ApprovalPanel(item: store.pending[0]).fixedSize(horizontal: false, vertical: true)
        ConversationComposer(bot: bot)
      }.background(Color.mantaSurface),
      store, "approval-prompt", 700, 318)
    try render(
      VStack(spacing: 0) {
        ApprovalPanel(item: store.pending[0]).fixedSize(horizontal: false, vertical: true)
        ConversationComposer(bot: bot)
      }.background(Color.mantaSurface)
        .environment(
          \.conversationLayout, ConversationLayout(width: 556, height: 600, preference: .standard)),
      store, "approval-short", 556, 236)
    store.pending[0].options = ["今回のみ許可", "このセッションで許可", "拒否", "中止"]
    store.pending[0].detail = #"{"command":"npm test -- LoginForm","reason":"ログイン時のエラー表示を調べます。"}"#
    store.pending.append(
      Approval(botID: bot.id, detail: "API のテストを開始", options: ["ワーカーを開始", "拒否"], action: .worker(api)))
    try render(ContentView(), store, "approval-many", 860, 600)
    try render(ContentView(focusedJobID: web.id), store, "approval-many-wide", 1280, 820)
    store.setAppearance(colors)
    store.draft = String(repeating: "エラー時の表示と API の内容も確認してください。", count: 4)
    try render(ContentView(), store, "approval-large", 860, 600)
    store.pending[0].options.append("次から同じ操作を許可する")
    store.pending[0].detail = String(repeating: "修正を確認してください。\n", count: 18)
    try render(ContentView(), store, "approval-long", 860, 600)
    store.setAppearance(DisplayPreferences())
    store.draft = ""
    store.focusedApprovalID = store.pending.last?.id
    try render(ContentView(), store, "proposal", 860, 600, dark: true)
    store.pending = []
    store.library.jobs[0].status = "実行中"
    try schedules(store, bot: bot, projects: projects)
    store.reveal(decision.id)
    try render(ContentView(detail: .memory), store, "source", 1280, 820)
    store.reveal(request.id)
    try render(ContentView(detail: .memory), store, "source-compact", 860, 600, dark: true)
    store.restoreRecent()
    try store.record(
      bot.id, "assistant",
      "## 実行結果\n\n- **12 件**のテストが成功\n- 変更したファイルは `LoginForm.tsx` です。\n\n```sh\nnpm test -- LoginForm\n```"
    )
    try render(ContentView(), store, "code", 1100, 740)
    try store.record(bot.id, "system", "manta-api · 完了\n**テスト 12 件が成功**。認証エラーの文言を統一しました。")
    try render(ContentView(), store, "report", 1080, 700)
    let archive = Store(home: home.appendingPathComponent("outline"), executable: { _ in nil })
    archive.library = Library(bots: [bot], accounts: [personal], projects: projects, mainBotID: bot.id)
    archive.selected = bot.id
    let archived = try archive.history(bot.id)
    try render(TimelineSearch(), archive, "search-empty", 620, 502)
    let examples = [
      (-4, 16, 25, "来週から週次報告を金曜に変更して", "毎週金曜の 9 時に変更しました。次回は 12月25日です。"),
      (0, 10, 24, "ログイン画面の表示を直して", "Web と API を並行して進めますね。"),
      (0, 10, 31, "認証エラーの原因を調べて", "失敗したリクエストを確認中です。"),
    ]
    for (days, hour, minute, question, answer) in examples {
      let date = today.addingTimeInterval(TimeInterval(days * 86400 + hour * 3600 + minute * 60))
      try archived.append(Message(date: date, role: "user", text: question))
      try archived.append(Message(date: date.addingTimeInterval(30), role: "assistant", text: answer))
    }
    let outline = try TimelineIndex(scope: .requests(nil), history: archived)
    if case .request(let login) = outline.entries[1] {
      archive.library.jobs = [
        Job(botID: bot.id, project: projects[1], choice: choice, prompt: examples[2].3,
            status: "実行中", originMessageID: outline.entries[0].id),
        Job(botID: bot.id, project: projects[0], choice: choice, prompt: examples[1].3,
            status: "承認待ち", originMessageID: login.responseID),
      ]
    }
    try render(TimelineSearch(saved: outline), archive, "outline", 620, 502)
    archive.reveal(outline.entries[1].id, from: outline)
    try render(ContentView(), archive, "outline-source", 860, 600, dark: true)
    try render(TimelineSearch(saved: archive.historyIndex), archive, "outline-return", 620, 502, dark: true)
    let chosenDay = try TimelineIndex(scope: .requests(today), history: archived)
    try render(TimelineSearch(saved: chosenDay), archive, "outline-day", 620, 502)
    let olderRequests = (0..<165).map { n in
      Message(
        date: today.addingTimeInterval(-7 * 86400 + Double(n) * 90),
        role: n.isMultiple(of: 2) ? "user" : "assistant",
        text: n.isMultiple(of: 2) ? "検証の依頼 \(n / 2 + 1)" : "検証 \(n / 2 + 1) を終えました。")
    }
    try archived.transaction {
      for message in olderRequests { try archived.append(message) }
    }
    archive.restoreRecent()
    try render(ContentView(), archive, "history-latest", 1280, 820)
    var earlier = try TimelineIndex(scope: .requests(nil), history: archived)
    try earlier.loadNext(history: archived)
    archive.reveal(olderRequests[32].id, from: earlier)
    try render(ContentView(), archive, "history-middle", 860, 600)
    try render(TimelineSearch(saved: archive.historyIndex), archive, "history-return", 620, 502)
    try render(
      TimelineSearch(query: "見つからない語"), store, "search-none", 620, 502,
      dark: true)
    try render(TimelineSearch(query: "エラー"), store, "search", 620, 502)
    store.setAppearance(colors)
    try render(ContentView(), store, "large-compact", 860, 600)
    try render(ContentView(detail: .memory), store, "memory-large", 860, 600)
    try render(
      NoteEditor(target: .item(store.memorySections[1]), initial: store.memory),
      store, "edit-note-large", 520, 286)
    try render(ContentView(detail: .automation), store, "schedules-large", 860, 600)
    try render(
      AutomationEditor(value: store.scheduler.automations[1], scheduler: store.scheduler),
      store, "edit-schedule-large", 560, 552)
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
    store.settingsPage = .appearance
    try render(SettingsView(appearanceTab: .sidebar), store, "sidebar-max", 1120, 740)
    colors.width = .full
    store.setAppearance(colors)
    store.library.jobs = []
    try render(ContentView(), store, "full-width", 1560, 930)
    try history.append(
      Message(
        role: "user",
        text: String(repeating: "見直した点と理由を書いて。\n", count: 60)
          + "登録フォームの修正について報告し、" + String(repeating: "\n", count: 10) + "変更点と次の予定を先に書いてください。"))
    try render(TimelineSearch(query: "変更点"), store, "search-long", 620, 502)
  }

  static func dropdowns(_ store: Store, projects: [Project]) throws {
    defer { store.setAppearance(DisplayPreferences()) }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "Asia/Tokyo")!
    calendar.firstWeekday = 1
    let start = calendar.date(from: DateComponents(year: 2026, month: 12, day: 22, hour: 15))!
    let date = ScheduleDateDraft(date: start, calendar: calendar)
    try render(
      ScheduleDatePanel(draft: date, zone: "Asia/Tokyo", now: start.addingTimeInterval(-86400)) { _ in },
      store, "menu-calendar", 336, 418)
    let accounts = store.accounts + [Account(provider: .agy, name: "work")]
    let entries = [DropdownOption("", "未設定")] + accounts.map(DropdownOption.account)
    try render(
      DropdownList(options: entries, selection: accounts[0].id) { _ in },
      store, "menu-accounts", 325, 166)
    try render(
      DropdownList(
        options: DropdownOption.permissions(for: .codex, current: ""), selection: "", width: 360
      ) { _ in }, store, "menu-permissions", 360, 166)
    try render(
      DropdownList(options: MemoryAction.options(isItem: true, busy: false), width: 246) { _ in },
      store, "menu-memory", 246, 175)
    try render(
      DropdownList(options: MemoryAction.options(isItem: true, busy: true), width: 246) { _ in },
      store, "menu-memory-disabled", 246, 175, dark: true)
    let many = (1...24).map { Account(provider: .claude, name: "work-\($0)") }
    try render(
      DropdownList(options: many.map(DropdownOption.account), selection: many[19].id) { _ in },
      store, "menu-search", 325, 336)
    var custom = DisplayPreferences()
    custom.accent = .violet
    store.setAppearance(custom)
    try render(
      DropdownList(
        options: DropdownOption.destinations(projects, current: projects[0]),
        selection: .some(projects[0]), width: 354
      ) { _ in }, store, "menu-projects", 354, 164, dark: true)
    custom.uiScale = 120
    store.setAppearance(custom)
    var invalid = date
    invalid.browse(1)
    invalid.time = "25:10"
    try render(
      ScheduleDatePanel(draft: invalid, zone: "Asia/Tokyo", now: start) { _ in },
      store, "menu-calendar-invalid", 336, 452, dark: true)
    let other = Project(path: "/Projects/previous/account/team/project/sources/manta-web")
    try render(
      DropdownList(
        options: DropdownOption.destinations(projects, current: other),
        selection: .some(other), width: 310
      ) { _ in }, store, "menu-projects-missing", 310, 230, dark: true)
    let approval = Approval(
      botID: store.selected, detail: "テストの実行",
      options: ["今回のみ許可", "このセッションで許可", "次から同じ操作を許可する", "拒否", "中止"],
      action: .permission(key: store.selected, nonce: "preview", reply: { _ in }))
    try render(
      DropdownList(options: approval.answerOptions, width: 332) { _ in },
      store, "menu-replies", 332, 216, dark: true)
  }

  static func settingsVariants(_ store: Store, projects: [Project]) throws {
    let saved = store.library
    defer {
      store.library = saved
      store.settingsPage = .bot
      store.settingsBotTab = .basics
      store.worktreeCleanupRows = []
      store.setAppearance(DisplayPreferences())
    }
    store.viewport.width = 880
    let agy = Account(provider: .agy, name: "work")
    store.library.accounts += [agy, Account(provider: .go, name: "personal")]
    store.library.bots[0].allowed.append(agy.id)
    store.library.projects.append(Project(path: "/Projects/design-notes"))
    try render(SettingsView(), store, "settings", 1120, 740)
    try render(SettingsView(), store, "settings-wide", 1720, 920)
    store.settingsBotTab = .agents
    var routed = Job(botID: store.library.bots[0].id, project: .taskFolder, choice: store.library.bots[0].main, prompt: "テスト")
    routed.workerDecision = WorkerDecision(reason: "テストが必要なため。", rule: "複数のファイルに及ぶ修正は、テストを実行できる担当に任せる。")
    store.library.jobs.insert(routed, at: 0)
    try render(SettingsView(), store, "settings-agents", 1120, 740)
    store.library.jobs.removeFirst()
    store.settingsBotTab = .projects
    try render(SettingsView(), store, "settings-projects", 1120, 740)
    store.settingsBotTab = .memory
    try render(SettingsView(), store, "settings-memory", 1120, 740)
    var enlarged = DisplayPreferences()
    enlarged.uiScale = 120
    store.setAppearance(enlarged)
    for (tab, name) in [(BotSettingsTab.projects, "projects"), (.basics, "bot"), (.agents, "roles"), (.memory, "memory")] {
      store.settingsBotTab = tab
      try render(SettingsView(), store, "settings-compact-" + name, 860, 600, dark: true)
    }
    store.setAppearance(DisplayPreferences())
    store.settingsPage = .cleanup
    try render(SettingsView(), store, "cleanup-empty", 860, 600)
    let examples = ["ログイン画面の仕組みを調べる", "エラーの原因を確認する", "導入手順を書き直す"]
    let results: [WorktreeCleanupOutcome] = [
      .eligible, .kept("未コミットの変更、未追跡ファイル、または無視されたファイルがあります。"), .kept("保持期間内です。")
    ]
    store.worktreeCleanupRows = examples.enumerated().map { index, task in
      let project = index < projects.count ? projects[index] : Project(path: "/Projects/manta-docs")
      let job = Job(botID: store.selected, project: project, choice: store.bots[0].main,
                    prompt: task, status: "完了", finishedAt: .now)
      return WorktreeCleanupRow(job: job, outcome: results[index])
    }
    try render(SettingsView(), store, "cleanup", 1120, 740)
    store.setAppearance(enlarged)
    try render(SettingsView(), store, "cleanup-compact", 860, 600, dark: true)
  }

  static func usageVariants(
    _ store: Store, bot: Bot, personal: Account, work: Account,
    limits: [UsageWindow], tokens: UsageTokens
  ) throws {
    let saved = store.library
    defer {
      store.library = saved
      store.setAppearance(DisplayPreferences())
    }
    let now = Date()
    var calls = [UsageCall]()
    for (i, n) in [56, 24, 63, 19, 94, 61, 28].enumerated() {
      let time = Calendar.current.date(byAdding: .day, value: i - 6, to: now)!
      for (provider, model, amount) in [
        (Provider.codex, "gpt-5.4", n), (.claude, "claude-sonnet-4-6", [12, 37, 44, 52, 67, 64, 19][i])
      ] {
        let sample = UsageSample(model: model, tokens: UsageTokens(
          input: amount * 15500, output: amount * 2050, cacheRead: amount * 51000), reasoning: amount * 700)!
        calls.append(UsageCall(date: time, session: model + String(i % 6), provider: provider, samples: [sample]))
      }
    }
    let report = UsageReport(calls: calls, days: 7, now: now)
    try render(UsageReportView(period: .constant(7), report: report), store, "usage-report", 960, 780, dark: true)
    try render(UsageReportView(period: .constant(7), report: UsageReport(calls: [], days: 7)), store,
               "usage-report-empty", 828, 552)
    var big = DisplayPreferences()
    big.uiScale = 120
    store.setAppearance(big)
    try render(UsageReportView(period: .constant(7), report: report, tokens: true, byModel: true), store,
               "usage-report-compact", 828, 552)
    try render(UsageReportView(period: .constant(7), report: report, tokens: true, byModel: true), store,
               "usage-report-models", 828, 1030)
    let unknown = UsageSample(model: "opencode-go/kimi-k3", tokens: UsageTokens(input: 2100, output: 350))!
    calls.append(UsageCall(date: now, session: "extra", provider: .go, samples: [unknown]))
    let mixed = UsageReport(calls: calls, days: 30, now: now)
    try render(UsageReportView(period: .constant(30), report: mixed, byModel: true), store,
               "usage-report-mixed", 828, 1250, dark: true)
    store.setAppearance(DisplayPreferences())
    let agy = Account(provider: .agy, name: "work")
    let go = Account(provider: .go, name: "team@example.com · Studio")
    if let index = store.library.accounts.firstIndex(where: { $0.id == work.id }) {
      store.library.accounts[index].link = CLILink(
        provider: work.provider, directory: store.home, subject: "demo", label: "work@example.com")
    }
    store.library.accounts += [agy, go]
    store.library.bots[0].allowed = [agy.id]
    store.library.bots[0].main.accountID = agy.id
    let groups = ["Gemini models", "Claude and GPT models"].flatMap { title in
      limits.enumerated().map { index, value in
        UsageWindow(
          id: title + value.id, label: value.label, group: title,
          usedPercent: title.hasPrefix("Gemini") ? value.usedPercent : [61, 23][index],
          resetsAt: value.resetsAt)
      }
    }
    var acpTokens = tokens
    acpTokens.cacheRead = nil
    store.usage.receive(
      UsageReading(windows: groups, tokens: acpTokens), accountID: agy.id, botID: bot.id, jobID: nil
    )
    try render(ContentView(), store, "wide-usage", 1920, 1080, dark: true)
    try render(ContentView(), store, "usage-compact", 860, 600)
    try render(
      UsageDetails(usage: store.usage, accountID: agy.id), store, "usage-groups", 400, 456,
      dark: true)
    store.library.bots[0].allowed = [work.id, agy.id, go.id, personal.id]
    store.library.bots[0].worker.accountID = personal.id
    if let ticket = store.usage.begin(go.id, force: true) {
      store.usage.finish(go.id, ticket: ticket, result: .failure(MantaError("使用枠を確認してください。")))
    }
    try render(UsageDetails(usage: store.usage, accountID: go.id), store, "usage-go-link", 400, 366, dark: true)
    store.usage.clear(go.id)
    store.usage.receive(
      UsageReading(windows: [
        UsageWindow(id: "hour", label: "5時間", usedPercent: 0),
        UsageWindow(id: "week", label: "週間", usedPercent: 88.5),
        UsageWindow(id: "month", label: "月間", usedPercent: 100, limited: true),
      ]), accountID: go.id, botID: bot.id, jobID: nil)
    store.usage.receive(UsageReading(windows: limits), accountID: work.id, botID: bot.id, jobID: nil)
    try render(ContentView(), store, "usage-multiple", 1720, 960, dark: true)
    try render(ContentView(), store, "usage-multiple-compact", 860, 600)
    try render(UsageDetails(usage: store.usage, accountID: go.id), store, "usage-limits", 400, 332)
    try render(
      UsageDetails(usage: store.usage, accountID: work.id), store, "usage-claude", 400, 278)
    var enlarged = DisplayPreferences()
    enlarged.uiScale = 120
    store.setAppearance(enlarged)
    try render(ContentView(), store, "usage-large", 860, 600, dark: true)
    if let ticket = store.usage.begin(agy.id, force: true) {
      store.usage.finish(agy.id, ticket: ticket, result: .failure(MantaError("使用量を取得できませんでした。")))
    }
    try render(ContentView(), store, "usage-stale", 1280, 820)
    try render(UsageDetails(usage: store.usage, accountID: agy.id), store, "usage-retry", 400, 456)
    store.usage.clear(agy.id)
    if let ticket = store.usage.begin(agy.id) {
      try render(ContentView(), store, "usage-loading", 1280, 820)
      store.usage.finish(
        agy.id, ticket: ticket, result: .failure(MantaError("Antigravity のログインを確認してください。")))
    }
    store.setAppearance(DisplayPreferences())
    try render(
      UsageDetails(usage: store.usage, accountID: agy.id), store, "usage-unavailable", 400, 224)
  }

  static func schedules(_ store: Store, bot: Bot, projects: [Project]) throws {
    let scheduler = store.scheduler
    let today = Calendar.current.startOfDay(for: Date())
    let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: today)!
    let friday = Calendar.current.nextDate(
      after: tomorrow, matching: DateComponents(hour: 17, weekday: 6), matchingPolicy: .nextTime)!
    let yesterday = today.addingTimeInterval(-3600)
    let release = Automation(
      botID: bot.id, name: "リリースを確認", prompt: "リリース後のログイン画面を確認して。",
      project: projects[0], startsAt: tomorrow.addingTimeInterval(15 * 3600))
    try render(ContentView(detail: .automation), store, "schedules-empty", 860, 600)
    try render(
      AutomationEditor(value: release, scheduler: scheduler), store,
      "new-schedule", 560, 552)
    let older = Automation(
      botID: bot.id, name: "リリース前のチェック", prompt: "差分を確認して。", startsAt: yesterday)
    scheduler.save(older)
    scheduler.tick(
      bots: [bot], now: yesterday,
      run: { _, id, _ in
        scheduler.finish(id, result: "変更点を確認しました。全テストが成功しています。")
      }, upkeep: { _ in })
    try render(ContentView(detail: .automation), store, "schedules-finished", 1280, 820)
    scheduler.remove(older.id)
    scheduler.save(release)
    scheduler.save(
      Automation(
        botID: bot.id, name: "週次レポートを作成", prompt: "今週の変更点と来週の予定をまとめて。",
        recurrence: .weekly, startsAt: friday))
    scheduler.save(
      Automation(
        botID: bot.id, name: "未対応の PR を確認", prompt: "未対応の PR をまとめて。", project: projects[1],
        recurrence: .weekdays, startsAt: tomorrow.addingTimeInterval(9 * 3600), enabled: false))
    try render(ContentView(detail: .automation), store, "schedules", 1280, 856)
    try render(ContentView(detail: .automation), store, "schedules-compact", 860, 600, dark: true)
    try render(
      AutomationPanel(scheduler: scheduler, botID: bot.id, showingHistory: true).background(
        Color.mantaInspector), store, "schedule-history", 340, 820)
    try render(
      AutomationEditor(value: scheduler.automations[0], scheduler: scheduler), store,
      "edit-schedule", 560, 552)
    var removed = release
    removed.project = Project(path: "/Projects/archived-web")
    try render(
      AutomationEditor(value: removed, scheduler: scheduler), store, "schedule-invalid", 560, 552,
      dark: true)
    try render(
      AutomationEditor(value: older, scheduler: scheduler), store, "schedule-past", 560, 552)
  }

  static func codeExamples(home: URL, bot: Bot, account: Account) throws {
    let names = CommandLine.arguments.dropFirst()
    let prefixes = ["syntax-", "code-", "reading-", "transcript-", "jump-latest"]
    if !names.isEmpty && !names.contains(where: { name in prefixes.contains { name.hasPrefix($0) } }) {
      return
    }
    let store = Store(home: home, executable: { _ in nil })
    store.library = Library(bots: [bot], accounts: [account], projects: [])
    _ = try store.library.prepareMainBot()
    store.selected = bot.id
    let sample = #"""
      `badge` で未読が 0 件のときは空欄にします。

      ```swift
      // Hide empty badges.
      func badge(_ count: Int) -> String {
          if count == 0 { return "" }
          return "\(count) 件"
      }
      ```
      """#
    let snippet = MessageBody(text: sample, chat: true, onQuote: { _ in })
      .padding(18).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.mantaSurface)
    try render(snippet, store, "syntax-light", 628, 242)
    try render(snippet, store, "syntax-dark", 390, 242, dark: true)
    let request = Message(date: Date(), role: "user", text: """
      この TypeScript を Swift に書き換えて。関数名は `badge` のままで。
      ```ts
      const badge = (n: number) => n ? n + " 件" : "";
      ```
      """)
    let response = Message(date: Date(), role: "assistant", text: sample)
    store.messages = [
      Message(role: "assistant", text: "キャッシュ以外の使用量を確認しています。"),
      Message(role: "assistant", text: """
        最も容量が大きいのは生成物です。合計で **20 GB** あります。
        ### 1. リポジトリと生成物
        - **`~/src/studio`（26 GB）**＋ 作業領域（**2.3 GB**）
          - `outputs/` に過去の書き出しデータが **20 GB** あります。元のデータが残っているか、先に確認してください。
          - `.git/` には変更履歴が残っています。
        - その他のプロジェクトは `~/src/atelier`（4 GB）と `~/src/notes`（2 GB）です。
        ### 2. ワークツリー
        削除する前に、未保存の変更がないか確認しましょう。
        """),
    ]
    try render(ContentView(), store, "reading-wide", 1280, 890)
    try render(ContentView(), store, "reading-compact", 860, 890, dark: true)
    store.messages = (1...240).map { index in
      Message(role: index.isMultiple(of: 2) ? "assistant" : "user",
        text: "記録 \(index)\n" + (index.isMultiple(of: 6) ? sample : "対象の範囲を確認しました。"))
    }
    try render(ContentView(), store, "transcript-bottom", 1280, 820)
    try render(ContentView(), store, "jump-latest", 1280, 820)
    try render(ContentView(), store, "jump-latest-compact", 860, 600, dark: true)
    store.sourceMessageID = store.messages[109].id
    try render(ContentView(), store, "transcript-source", 860, 600, dark: true)
    store.sourceMessageID = nil
    store.messages = [request, response]
    try render(ContentView(), store, "code-conversation", 1280, 820)
    try render(ContentView(), store, "code-compact", 860, 600, dark: true)
    store.setChatChoice(account.chatDefault)
    store.navigate(.chat, push: false)
    store.messages = [request]
    var stream = Turn(botID: Library.initialBotID, jobID: nil, scheduled: nil)
    stream.output = String(sample.dropLast(5))
    stream.activity = "回答を作成中"
    store.turns[Library.initialBotID] = stream
    try render(ContentView(), store, "code-streaming", 960, 720, dark: true)
    store.turns = [:]
    let long = "以下の処理を確認して。\n```py\n" + (1...28).map { "print(\"行\", \($0))" }.joined(separator: "\n") + "\n```"
    store.messages = [Message(date: Date(), role: "user", text: long)]
    try render(ContentView(), store, "code-folded", 860, 600)
    var large = DisplayPreferences()
    large.codeSize = 19
    large.codeFont = "Menlo"
    large.fontSize = 19
    large.uiScale = 120
    store.setAppearance(large)
    store.messages = [Message(date: Date(), role: "assistant", text: """
      ```sh
      npm test -- --coverage --runInBand --testPathPattern=components/LoginForm.test.tsx
      ```
      ```text
      12 passed · 0 failed
      ```
      """)]
    try render(ContentView(), store, "code-large", 860, 600, dark: true)
  }

  static func render<V: View>(
    _ view: V, _ store: Store, _ name: String, _ width: CGFloat, _ height: CGFloat,
    dark: Bool = false
  ) throws {
    let names = CommandLine.arguments.dropFirst()
    guard names.isEmpty || names.contains(name) else { return }
    let frame = NSRect(x: 0, y: 0, width: width, height: height)
    let content = view.environmentObject(store).environmentObject(store.services)
      .environmentObject(store.scheduler).mantaStyle(store.appearance)
      .interfaceZoom(store.appearance.zoomFactor)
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
    defer { window.contentView = nil }
    host.frame = frame
    host.layoutSubtreeIfNeeded()
    if name.hasPrefix("jump-latest") {
      func transcript(_ view: NSView) -> TranscriptViewport? {
        if let scroll = view as? TranscriptViewport { return scroll }
        for child in view.subviews {
          if let result = transcript(child) { return result }
        }
        return nil
      }
      guard let scroll = transcript(host) else { throw MantaError("会話が見つかりません。") }
      let clip = scroll.contentView
      clip.scroll(to: CGPoint(x: 0, y: max(0, clip.bounds.minY - 360)))
      scroll.reflectScrolledClipView(clip)
      host.layoutSubtreeIfNeeded()
    }
    let deferred = name.hasPrefix("search") || name.hasPrefix("syntax-") || name.hasPrefix("code")
    RunLoop.main.run(until: Date().addingTimeInterval(deferred ? 0.4 : 0.08))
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
