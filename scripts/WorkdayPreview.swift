import Foundation
import SwiftUI

extension Preview {
  static func workday(home: URL) throws {
    let names = CommandLine.arguments.dropFirst()
    if !names.isEmpty && !names.contains(where: { $0.hasPrefix("desk-") }) { return }
    let profiles = ProfileController(root: home, skillDirectory: home.appendingPathComponent("demo/skills"), executable: { _ in nil })
    defer { withExtendedLifetime(profiles) {} }
    guard let store = profiles.active else { throw MantaError("Could not open sample profile") }
    func screen(_ name: String, _ page: DeskPage, botID: String? = nil) throws {
      store.navigate(page, botID: botID, push: false)
      try render(ContentView(), store, "desk-" + name, 1280, 820)
      try render(ContentView(), store, "desk-" + name + "-compact", 860, 600, dark: true)
    }
    try screen("empty", .chat)
    try screen("no-chat", .chat)
    try screen("no-services", .services)
    try screen("no-reviews", .reviews)
    try screen("no-schedules", .schedules)
    try screen("no-requests", .requests)
    let personal = Account(provider: .codex, name: "personal")
    let work = Account(provider: .claude, name: "work")
    store.addAccount(personal)
    store.addAccount(work)
    try screen("choose-account", .chat)
    let web = Project(path: "/Projects/web")
    let api = Project(path: "/Projects/api")
    var dev = Bot(id: "dev", name: "ヤッチョ", allowed: [personal.id], main: personal.chatDefault,
                  worker: Choice(accountID: personal.id), upkeepDays: 0, projectIDs: [web.id, api.id])
    dev.role = "Web・API 開発"
    var mina = Bot(id: "mina", name: "ミナ", allowed: [work.id], main: work.chatDefault, upkeepDays: 0)
    mina.role = "集計・週次レポート"
    var sora = Bot(id: "sora", name: "ソラ", allowed: [personal.id], main: personal.chatDefault, upkeepDays: 0)
    sora.role = "会議資料の作成"
    store.library.bots += [dev, mina, sora]
    store.library.projects = [web, api]
    store.setChatChoice(personal.chatDefault)
    try screen("main-start", .chat)
    let owner = store.mainBotID
    var goal = try BotGoal("検索画面の修正と動作確認", choice: personal.chatDefault)
    goal.rounds = 2
    goal.owner = owner
    goal.author = "Manta"
    goal.created = Date()
    goal.progress = "Web の検索テストが通りました。API の変更に承認が必要です。"
    let before = store.messages
    goal.origin = try store.record(owner, "user", "Web と API の検索エラーを直して。両方のテストが通るまでお願い。")
    goal.results = ["sample-round"]
    goal.waiting = "sample-round"
    store.library.goals = ["task/sample": goal]
    var finishedWeb = Job(botID: owner, project: web, choice: personal.chatDefault, prompt: "検索テストを確認", status: "完了")
    finishedWeb.workID = "sample-round"
    var waitingAPI = Job(botID: owner, project: api, choice: personal.chatDefault, prompt: "検索条件を更新", status: "承認待ち")
    waitingAPI.workID = "sample-round"
    store.library.jobs = [finishedWeb, waitingAPI]
    store.pending = [Approval(botID: owner, jobID: waitingAPI.id, detail: "検索条件の検証処理を更新します。",
      options: ["今回のみ許可", "拒否"], workID: "sample-round", action: .permission(key: waitingAPI.id, nonce: "sample", reply: { _ in }))]
    try screen("task-list", .requests)
    try screen("task-detail", .request("task/sample"))
    store.pending = []
    store.library.jobs = []
    try screen("goal", .chat)
    store.draft = "/"
    try screen("commands", .chat)
    store.draft = ""
    store.library.goals = nil
    store.messages = before
    try render(ComposerActions(canDelegate: true) { _ in }, store, "desk-add-main", 208, 100)
    try render(ComposerActions(canDelegate: false) { _ in }, store, "desk-add-bot", 208, 100, dark: true)
    try screen("ready", .dashboard)
    try render(ContentView(), store, "desk-ready-wide", 1920, 1080, dark: true)
    let now = Date()
    let day = Calendar.current.startOfDay(for: now)
    func time(_ hour: Int, _ minute: Int = 0) -> Date {
      day.addingTimeInterval(Double(hour * 3600 + minute * 60))
    }
    var github = ServiceConnection.draft(for: .github)
    github.name = "開発チーム"
    var oauth = github
    oauth.id = UUID()
    let manual = github
    github.gitHubAccount = GitHubAccount(login: "akari", id: 123, clientID: "Iv1.1234567890abcdef")
    github.keepLogin = true
    let shared = ServiceHub(home: home.appendingPathComponent("shared"),
                            gitHubApp: GitHubAppRegistration(clientID: github.gitHubAccount?.clientID,
                                                            slug: "manta-demo"))
    let challenge = GitHubOAuth.Code(value: "ABCD-EFGH", expires: time(10,49))
    var selectedRepos = oauth
    selectedRepos.allGitHubRepositories = false
    selectedRepos.scopes = ["team/web", "team/docs"]
    let gitea = ServiceConnection(kind: .gitea, name: "社内サーバー", server: "https://git.example.org",
                                  scopes: ["team/api"])
    let calendar = ServiceConnection(kind: .calendar, name: "仕事用", scopes: ["primary"])
    let slack = ServiceConnection(kind: .slack, name: "社内", scopes: ["C012345678"])
    let pull = "https://github.com/team/web/pull/482"
    let review = InboxItem(id: "review", connectionID: github.id, kind: .review, scope: "team/web #482",
                           title: "ログインのエラー表示", detail: "高橋", date: time(9,12),
                           url: URL(string: pull), references: [pull])
    let meeting = InboxItem(id: "meeting", connectionID: calendar.id, kind: .event, scope: "仕事用",
                            title: "リリース判定", date: time(14), end: time(14,45), references: [pull])
    let question = InboxItem(id: "mention", connectionID: slack.id, kind: .mention, scope: "開発",
                             title: "あなた　再試行の文言も見てもらえますか？", detail: "高橋",
                             date: time(9,48), references: [pull])
    let watch = ThreadWatch(connectionID: slack.id, channel: "C012345678", parent: "100.2", message: "100.2")
    let sent = InboxItem(id: watch.id, connectionID: slack.id, kind: .sent,
                         scope: "開発環境", title: "検証アカウントの発行をお願いします。",
                         date: time(-8), thread: watch)
    let items = [
      review, meeting, question, sent,
      InboxItem(id: "api", connectionID: gitea.id, kind: .review, scope: "api #81", title: "決済リトライの上限",
                date: time(9,2)),
      InboxItem(id: "standup", connectionID: calendar.id, kind: .event, scope: "仕事用",
                title: "開発チーム定例", detail: "オンライン", date: time(11), end: time(11,30)),
      InboxItem(id: "one", connectionID: calendar.id, kind: .event, scope: "仕事用",
                title: "1 on 1　佐藤さん", detail: "会議室 3", date: time(16), end: time(16,30))
    ]
    store.services.preview([gitea], items, at: now)
    try screen("gitea-only", .dashboard)
    store.services.preview([slack], items, at: now)
    try screen("slack-only", .dashboard)
    store.services.preview([github, gitea, calendar, slack], items, at: now)
    store.services.track(watch, true)
    let memo = try store.record(mina.id, "user", "レポートで分からない件数は未確認と書いてね。")
    try store.history(mina.id).remember("どの集計でも、件数が不明なら「0件」とせず「未確認」と書く。", source: memo)
    try store.history(mina.id).saveSoul("毎週の変更を集計し、先週との差が分かるようにまとめる。\n集計した期間と出典を添えて、数字を確かめられるようにする。")
    let weekly = Automation(botID: sora.id, name: "週次レポートを作成", prompt: "今週のリリース件数を集計して、翌週に確認することと一緒に週報にまとめて。",
                            recurrence: .weekly, startsAt: time(-159))
    store.scheduler.save(weekly)
    store.scheduler.tick(bots: store.bots, now: time(-159), run: { _, id, _ in
      store.scheduler.finish(id, result: "リリースは3件でした。\n\n来週はログイン画面の表示を確認します。")
    }, upkeep: { _ in })
    var reassigned = weekly
    reassigned.startsAt = Calendar.current.nextDate(
      after: now, matching: DateComponents(hour: 9, weekday: 6), matchingPolicy: .nextTime)!
    reassigned.botID = mina.id
    store.scheduler.save(reassigned)
    store.scheduler.save(Automation(botID: sora.id, name: "リリース判定の資料を準備", prompt: "会議資料をまとめて", startsAt: time(13)))
    store.scheduler.save(Automation(botID: "", name: "リリース後の動作確認", prompt: "表示を確認", project: web, recurrence: .weekly, startsAt: time(177)))
    let ask = try store.record(dev.id, "user", "web #482 のエラー文言を調べて\n" + pull)
    let answer = try store.record(dev.id, "assistant", "次に何をするかが分かる「再試行」を推奨します。", requestID: ask, choice: dev.main)
    if let response = try store.history(dev.id).message(answer) {
      try store.keepResult(response, in: dev.id, title: "web #482 のエラー文言を調べて")
    }
    let first = Job(botID: dev.id, project: web, choice: dev.worker, prompt: "リリースノートの下書きを作って",
                    status: "実行中", startedAt: time(10,27))
    let second = Job(botID: dev.id, project: api, choice: dev.worker, prompt: "ログインのテストを実行して",
                     status: "承認待ち", startedAt: time(9,52))
    store.library.jobs = [first, second]
    var running = Turn(botID: dev.id, jobID: first.id, scheduled: nil)
    running.activity = "変更点を集めています"
    store.turns[first.id] = running
    store.pending = [Approval(botID: dev.id, jobID: second.id, detail: "npm test -- LoginForm",
                              options: ["今回のみ許可", "拒否"],
                              action: .permission(key: second.id, nonce: "preview", reply: { _ in }))]
    let q = try store.record(Library.initialBotID, "user", "「お手すきの際に」を英語で自然に言いたい")
    try store.record(Library.initialBotID, "assistant", "同僚なら **when you get a chance** が自然です。\n\nCould you take a look when you get a chance?\n\n少し丁寧にしたければ **when you have a moment** も使えます。", requestID: q)
    store.navigate(.dashboard, push: false)
    store.draft = "14時のリリース判定で、何を確認すればいい？"
    try screen("today", .dashboard)
    try render(ContentView(), store, "desk-monitor", 1920, 1080, dark: true)
    try screen("chat", .chat)
    if names.isEmpty || names.contains(where: { $0.hasPrefix("desk-markers") || $0.hasPrefix("desk-format") }) {
      let previous = store.draft
      store.draft = "> 金曜の変更点を教えてください。\n> 動作確認の結果もお願いします。\n- ログイン画面を確認\n- 変更点をまとめる"
      try screen("markers", .chat)
      let sent = QuotableText(
        text: "> 金曜の変更点を教えてください。動作確認の結果も一緒にお願いします。\n> 確認したら返信してください。\n- ログイン画面を確認\n> 別の引用です。",
        style: .sent, onQuote: nil)
      try render(sent.padding(16).background(Color.mantaSurface), store, "desk-markers-sent", 340, 192)
      store.draft = "1. *重要* な変更と _補足_\n2. ~修正前~ から **修正後** へ\n> `git status` で確認"
      try screen("format", .chat)
      try render(QuotableText(text: store.draft, style: .sent, onQuote: nil)
        .padding(16).background(Color.mantaSurface), store, "desk-format-sent", 410, 128)
      store.draft = "```swift\nlet title = \"**原文**\"\n```"
      try screen("format-code", .chat)
      store.draft = previous
    }
    for percent in [80, 110, 140] {
      var display = store.appearance
      display.zoomPercent = percent
      store.setAppearance(display)
      try render(ContentView(), store, "desk-zoom-\(percent)", 1440, 900)
      try render(ContentView(), store, "desk-zoom-\(percent)-compact",
                 max(860, 740 * display.zoomFactor), max(600, 500 * display.zoomFactor), dark: true)
    }
    store.zoom(.reset)
    let approval = try store.proposeHandoff(project: "web", task: "ログインできない理由と、再試行の手順が分かるか確認して。", origin: q)
    store.pending.append(approval)
    try screen("handoff", .chat)
    store.pending.removeLast()
    try screen("requests", .requests)
    if let run = store.scheduler.runs.first {
      try screen("result", .request(run.workID))
    }
    try screen("approvals", .approvals)
    try screen("schedules", .schedules)
    try screen("schedule", .schedule(weekly.id))
    store.openBotChat(mina.id, push: false)
    try render(ContentView(), store, "desk-bot-chat", 1280, 820)
    try render(ContentView(), store, "desk-bot-chat-compact", 860, 600, dark: true)
    guard let sampleCatalog = store.resources(for: work) else { throw MantaError("Missing demo resources") }
    for (base, name, summary) in [
      (sampleCatalog.shared, "release", "リリースノートを作成する"),
      (sampleCatalog.roots[0].0, "review", "差分を確認し、リスクとテスト結果を整理する")
    ] {
      let folder = base.appendingPathComponent(name)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try "---\ndescription: \(summary)\n---\n".write(to: folder.appendingPathComponent("SKILL.md"),
                                                    atomically: true, encoding: .utf8)
    }
    try #"{"mcpServers":{"design-tools":{"command":"design-tools"}}}"#
      .write(to: sampleCatalog.commonMCP, atomically: true, encoding: .utf8)
    store.draft = "/re"
    try render(ContentView(), store, "desk-skills-wide", 1280, 820)
    try render(ContentView(), store, "desk-skills-compact", 860, 600, dark: true)
    try #"{"mcpServers":{"docs":{"url":"https://example.org/mcp"}}}"#
      .write(to: sampleCatalog.roots[0].1, atomically: true, encoding: .utf8)
    store.settingsPage = .skills
    try render(SettingsView(), store, "desk-tools", 1160, 800)
    try render(SettingsView(), store, "desk-tools-compact", 860, 600, dark: true)
    store.settingsPage = .mcp
    try render(SettingsView(), store, "desk-mcp", 1160, 800)
    try render(SettingsView(), store, "desk-mcp-compact", 860, 600, dark: true)
    let demoServer = MCPServer(name: "docs", file: sampleCatalog.roots[0].1, native: true,
                              entry: ["url": "https://example.org/mcp"])
    let demoSkill = SharedSkill(name: "review", summary: "", file: sampleCatalog.roots[0].0.appendingPathComponent("review/SKILL.md"),
                               provider: .claude, source: sampleCatalog.roots[0].0.appendingPathComponent("review"))
    for (name, item, move) in [("copy", ResourceAction.skill(demoSkill), false),
                                ("move", .server(demoServer), true), ("enable", .enable(demoServer), false)] {
      let sheet = ResourceTransferSheet(action: item, source: sampleCatalog, exists: false,
                                        active: false, move: move) { _, _ in }
      try render(sheet, store, "desk-" + name, 500, 580, dark: move)
    }
    store.draft = ""
    try screen("profile", .profile, botID: mina.id)
    try screen("services", .services)
    try screen("reviews", .reviews)
    try screen("review", .external(review.id))
    try screen("gitea", .external("api"))
    try screen("meeting", .external(meeting.id))
    try screen("mention", .external(question.id))
    try screen("replies", .replies)
    try screen("waiting", .waiting)
    var personalGitHub = github
    personalGitHub.name = "GitHub"
    store.services.preview([personalGitHub, gitea, calendar, slack], items, at: now,
                           warnings: [github.id: "一部の組織の依頼を取得できません。GitHub で組織の SSO 承認を確認してください。"])
    try screen("github-partial", .reviews)
    store.services.preview([github, gitea, calendar, slack], items, at: now.addingTimeInterval(-600),
                           warnings: [slack.id: "通信できませんでした。接続を確認して再試行してください。"])
    try screen("stale", .replies)
    store.services.preview([github, gitea, calendar, slack], items, at: now)
    try render(ShareReference(item: review, event: meeting), store, "desk-share", 510, 535)
    try render(ConnectionEditor(value: .draft(for: .calendar)), store, "desk-google", 560, 510)
    try render(ConnectionEditor(value: .draft(for: .calendar)), store, "desk-google-wide", 820, 540, dark: true)
    try render(ConnectionEditor(value: .draft(for: .slack)), store, "desk-slack-login", 560, 520)
    try render(ConnectionEditor(value: .draft(for: .gitea)), store, "desk-gitea-login", 560, 520)
    try render(ConnectionEditor(value: gitea), store, "desk-connection", 560, 500)
    try render(ConnectionEditor(value: selectedRepos), store, "desk-github-selected", 560, 454)
    try render(ConnectionEditor(value: github), store, "desk-github-linked", 560, 462)
    try render(ConnectionEditor(value: oauth, stage: .setup), store, "desk-github-setup", 560, 512)
    try render(ConnectionEditor(value: oauth, stage: .code(challenge)), store, "desk-github-code", 560, 340)
    store.services.preview([manual, gitea, calendar, slack], items, at: now)
    try render(ConnectionEditor(value: oauth), store, "desk-github", 560, 406)
    try render(ConnectionEditor(value: oauth).environmentObject(shared), store, "desk-github-shared", 560, 422)
    try render(ConnectionEditor(value: manual), store, "desk-github-token", 560, 500)
    store.services.preview([github, gitea, calendar, slack], items, at: now)
    try render(WorkRequest(request: "API のテストを追加", selected: [web.id, api.id], chosen: dev.id),
               store, "desk-work", 500, 525)
    try render(AutomationEditor(value: reassigned, scheduler: store.scheduler), store,
               "desk-editor", 560, 552)
    let source = try store.record(mina.id, "user", "毎週金曜9時にリリース件数と翌週の確認事項をまとめて。")
    let proposal = ScheduleSuggestion.Proposal(
      name: reassigned.name, prompt: reassigned.prompt,
      start: ScheduleSuggestion.localTime(in: .current).string(from: reassigned.startsAt), recurrence: "weekly")
    if let suggestion = ScheduleSuggestion(proposal) {
      try store.record(mina.id, "assistant", "毎週金曜の9時に週報を作る予約案を用意しました。担当と日時を確認してください。",
                       requestID: source, suggestion: suggestion, choice: mina.main)
      try screen("proposal", .conversation, botID: mina.id)
      reassigned.source = ScheduleSource(conversation: mina.id, message: source)
      store.saveSchedule(reassigned)
      try screen("confirmed", .conversation, botID: mina.id)
    }
    if let suggestion = ScheduleSuggestion(.init(
      name: "リリース状況を確認", prompt: "前回以降のリリースを確認し、変更点をまとめて。",
      start: "next", recurrence: "cron:0 9 * * 1,3,5")) {
      let request = try store.record(mina.id, "user", "月・水・金の朝9時にリリース状況を確認して。")
      try store.record(mina.id, "assistant", "予約案を用意しました。初回の日時を確認してください。",
                       requestID: request, suggestion: suggestion, choice: mina.main)
      try screen("cron", .conversation, botID: mina.id)
      let entry = suggestion.draft(from: mina.id, messageID: request, in: store.bots, mainBotID: store.mainBotID)
      try render(AutomationEditor(value: entry, scheduler: store.scheduler), store, "desk-cron-editor", 560, 552)
      store.saveSchedule(entry)
      try screen("cron-list", .schedules)
    }
    var large = DisplayPreferences()
    large.uiScale = 120
    large.sidebarWidth = 200
    store.setAppearance(large)
    store.settingsPage = .accounts
    try render(SettingsView(), store, "desk-accounts-compact", 860, 600, dark: true)
    try render(ConnectionEditor(value: selectedRepos), store, "desk-github-selected-large", 560, 510, dark: true)
    try render(ConnectionEditor(value: github), store, "desk-github-linked-large", 560, 495, dark: true)
    try render(ConnectionEditor(value: oauth, stage: .setup), store, "desk-github-setup-large", 560, 530, dark: true)
    try render(ConnectionEditor(value: oauth, stage: .code(challenge)), store, "desk-github-code-large", 560, 390, dark: true)
    store.services.preview([manual, gitea, calendar, slack], items, at: now)
    try render(ConnectionEditor(value: oauth), store, "desk-github-large", 560, 460, dark: true)
    try render(ConnectionEditor(value: oauth).environmentObject(shared), store,
               "desk-github-shared-large", 560, 488, dark: true)
    try render(ConnectionEditor(value: manual), store, "desk-github-token-large", 560, 540, dark: true)
    store.services.preview([github, gitea, calendar, slack], items, at: now)
    try screen("large", .dashboard)
    try render(ShareReference(item: review, event: meeting, includeTime: true, includeLink: true),
               store, "desk-share-large", 510, 554)
    try render(AutomationEditor(value: reassigned, scheduler: store.scheduler), store,
               "desk-editor-large", 560, 552)
    large.sidebarWidth = 380
    store.setAppearance(large)
    try screen("large-chat", .chat)
    try screen("large-requests", .requests)
    try screen("large-profile", .profile, botID: mina.id)
  }
}
