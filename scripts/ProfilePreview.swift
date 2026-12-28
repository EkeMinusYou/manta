import SwiftUI

extension Preview {
  @MainActor
  static func profileExamples(home: URL, bot: Bot, account: Account) throws {
    let controller = ProfileController(root: home, executable: { _ in nil })
    guard let personal = controller.active else {
      throw MantaError("Preview profile could not be opened")
    }
    try controller.create(name: "仕事", symbol: "briefcase")
    guard let work = controller.active, let profileID = work.profileID else {
      throw MantaError("Preview work profile could not be opened")
    }
    work.library.accounts = [account]
    work.library.bots.insert(bot, at: 0)
    work.library.bots.insert(Bot(id: "qa", name: "品質管理"), at: 1)
    work.settingsPage = .profiles
    let notes = [
      SharedNote.soul: "報告には根拠となる資料を添える。\n",
      .memory: "定例会は毎週金曜の 10 時。\n",
    ]
    for (note, text) in notes {
      try ProfileKnowledge.save(text, note: note, in: work.home, expecting: "")
    }

    let switcher = ProfileSwitcherPanel(
      controller: controller, profileID: profileID, select: { _ in }, add: {}, settings: {})
    try render(switcher.frame(maxHeight: .infinity, alignment: .top), work, "profile-switcher", 308, 242)
    let recovery = ProfileRecovery(name: "仕事", issue: "プロフィールの保存先が見つかりません。",
      available: Array(controller.profiles.prefix(1)), reload: {}, select: { _ in })
    try render(recovery.frame(maxHeight: .infinity, alignment: .top).background(Color.mantaSurface),
               work, "profile-recovery", 520, 292)
    personal.unread.insert(personal.mainBotID)
    personal.pending = [
      Approval(botID: personal.mainBotID, detail: "Private sample approval", options: ["承認", "拒否"],
               action: .permission(key: personal.mainBotID, nonce: "preview", reply: { _ in }))
    ]
    personal.library.jobs = [
      Job(botID: personal.mainBotID, project: Project(path: "/Projects/PrivateExample"),
          choice: Choice(), prompt: "Private sample task", status: "実行中")
    ]
    try render(switcher.frame(maxHeight: .infinity, alignment: .top),
               work, "profile-switcher-counts", 308, 242)
    try render(ProfileForm(profile: nil, name: "仕事", symbol: "briefcase", save: { _, _ in }),
               work, "profile-create", 472, 336)
    try render(
      ProfileSettingsPane(controller: controller, profileID: profileID)
        .padding(.horizontal, 22).padding(.top, 20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color.mantaSurface),
      work, "profile-settings", 624, 590)
    try render(DeskSidebar(hub: work.services, height: 820, hide: {}),
               work, "profile-sidebar-wide", 260, 820)
    try render(DeskSidebar(hub: work.services, height: 600, hide: {}),
               work, "profile-sidebar-compact", 200, 600, dark: true)
    try render(SettingsView(), work, "profile-settings-wide", 1120, 740)
    try render(SettingsView(), work, "profile-settings-compact", 860, 600, dark: true)

    var preferences = work.appearance
    preferences.sidebarWidth = 354
    work.setAppearance(preferences)
    work.library.bots[0].name = "Machine Reliability Engineer"
    work.library.bots[1].name = "Manta Developer"
    work.openBotChat("qa")
    work.openSettings()
    try render(ContentView(), work, "profile-bot-wide", 1280, 780, dark: true)
    try render(ContentView(), work, "profile-bot-compact", 860, 600, dark: true)
    for index in 1...15 {
      work.library.bots.append(Bot(id: "fixture-\(index)", name: "担当 \(index)"))
    }
    try render(ContentView(), work, "profile-bot-scroll", 1120, 700, dark: true)
  }

  static func teamExamples(home: URL) throws {
    let controller = ProfileController(root: home, executable: { _ in nil })
    defer { withExtendedLifetime(controller) {} }
    try controller.create(name: "仕事", symbol: "briefcase")
    guard let store = controller.active else { throw MantaError("Preview work profile is missing") }
    let account = Account(provider: .codex, name: "work")
    store.openConversationSettings()
    try render(SettingsView(), store, "profile-first-account-wide", 1120, 740)
    try render(SettingsView(), store, "profile-first-account-compact", 860, 600, dark: true)
    store.showsSettings = false
    store.addAccount(account)
    store.openConversationSettings()
    try render(SettingsView(), store, "profile-first-permission-wide", 1120, 740)
    try render(SettingsView(), store, "profile-first-permission-compact", 860, 600, dark: true)
    store.showsSettings = false
    store.setChatChoice(account.chatDefault)
    guard let source = store.mainBot else { throw MantaError("Preview main bot is missing") }
    var dev = Bot(id: "dev", name: "開発担当", allowed: [account.id], main: account.chatDefault)
    var qa = Bot(id: "quality", name: "品質管理", allowed: [account.id], main: account.chatDefault)
    dev.role = "Web・API 開発"
    qa.role = "リリース判定"
    store.navigate(.chat)
    try render(BotRequest(), store, "profile-assign-empty", 532, 410)
    store.library.bots.append(contentsOf: [dev, qa])
    try render(BotRequest(request: "今週の変更点をまとめてください。", selected: [dev.id]),
               store, "profile-assign", 532, 466)
    store.navigate(.conversation, botID: dev.id)
    try render(WorkRequest(request: "類似サービスのリリース情報を比較してください。",
                           selected: [Project.taskFolder.id]), store, "profile-standalone", 500, 424, dark: true)
    store.navigate(.chat)
    let prompt = "今週のリリース準備"
    let origin = try store.record(source.id, "user", prompt)
    let response = try store.record(source.id, "assistant", "開発担当と品質管理に確認を依頼できます。",
                                    requestID: origin)
    let key = WorkItem.key(source.id, origin)
    let task = "今週の変更点と、リリース前に確認すべき点をまとめてください。"
    var first = try store.proposeDelegation(to: dev.id, task: task)
    first.workID = key
    var second = try store.proposeDelegation(to: qa.id, task: "テスト結果を確認")
    second.workID = key
    guard var one = first.delegation, var two = second.delegation else {
      throw MantaError("Preview delegation failed")
    }
    store.pending = [first]
    try render(DelegationPanel(approval: first, delegation: one), store,
               "profile-approval", 596, 230, dark: true)
    store.pending.append(second)
    try render(ContentView(), store, "profile-chat-wide", 1280, 820)
    try render(ContentView(), store, "profile-chat-compact", 860, 600, dark: true)
    store.pending = []
    one.requestID = try store.record(dev.id, "system", "Manta からの依頼\n今週の変更点を確認")
    one.resultID = try store.record(dev.id, "assistant", "変更は 3 件です。", requestID: one.requestID)
    one.state = .finished(.completed)
    two.requestID = try store.record(qa.id, "system", "Manta からの依頼\nテスト結果を確認")
    two.state = .workers(.completed)
    let receipt = WorkReceipt(id: key, botID: source.id, botName: source.name, choice: source.main,
       createdAt: .now, origin: origin, title: prompt, response: response, delegations: [one, two])
    store.library.receipts = [receipt]
    let job = Job(botID: qa.id, project: Project(path: "/Projects/アプリ"), choice: qa.workerChoice,
                  prompt: "テスト結果を確認", status: "承認待ち", workID: key, botName: qa.name,
                  delegationID: two.id)
    store.library.jobs = [job]
    guard let item = store.workItem(key) else { throw MantaError("Preview work item is missing") }
    let progress = DelegationProgress(item: item).padding(.horizontal, 20).padding(.top, 17)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .background(Color.mantaSurface)
    try render(progress, store, "profile-progress", 592, 298)
    store.pending = [
      Approval(botID: qa.id, jobID: job.id, detail: "テストを実行", options: ["今回のみ許可", "拒否"], workID: key,
               action: .permission(key: job.id, nonce: "preview", reply: { _ in }))
    ]
    store.navigate(.profile, botID: qa.id)
    try render(ContentView(), store, "profile-specialist-compact", 860, 600, dark: true)
    store.navigate(.profile, botID: dev.id)
    try render(ContentView(), store, "profile-specialist-wide", 1280, 820)
    store.navigate(.request(key))
    try render(ContentView(), store, "profile-result-wide", 1280, 820)
    try render(ContentView(), store, "profile-result-compact", 860, 600, dark: true)
    store.navigate(.requests)
    try render(ContentView(), store, "profile-requests-compact", 860, 600)
    store.navigate(.dashboard)
    try render(ContentView(), store, "profile-today-wide", 1500, 900)
    try render(ContentView(), store, "profile-today-compact", 860, 600, dark: true)
    var large = store.appearance
    large.uiScale = DisplayPreferences.uiScales.upperBound
    store.setAppearance(large)
    store.navigate(.chat)
    store.pending = [first, second]
    try render(ContentView(), store, "profile-chat-large", 860, 600, dark: true)

    store.pending = []
    store.setAppearance(DisplayPreferences())
    let icon = NSImage(contentsOfFile: "Assets/Manta.icns")
    guard let bytes = icon?.tiffRepresentation else { throw MantaError("Preview icon missing") }
    let sent = try ChatImage(data: bytes)
    let file = try sent.save(in: store.folder(source.id))
    let link = "![アイコン](attachments/\(file.lastPathComponent))"
    let question = try store.record(source.id, "user", "このアイコンを確認して\n" + link)
    _ = try store.record(source.id, "assistant", "こちらが現在の画像です。\n" + link, requestID: question)
    store.draftImages = [try ChatImage(data: bytes)]
    store.draft = "この画像と比較して"
    try render(ContentView(), store, "media-wide", 1280, 820)
    try render(ContentView(), store, "media-compact", 860, 600, dark: true)
    try render(BotRequest(request: task, selected: [dev.id, qa.id]), store, "profile-assign-large", 532, 540)
  }
}
