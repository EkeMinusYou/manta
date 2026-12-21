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
    work.library.bots.append(bot)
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
    personal.pending = [
      Approval(botID: personal.mainBotID, detail: "Private sample approval", options: ["承認", "拒否"])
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
      work, "profile-settings", 624, 474)
    try render(DeskSidebar(hub: work.services, height: 820, hide: {}),
               work, "profile-sidebar-wide", 260, 820)
    try render(DeskSidebar(hub: work.services, height: 600, hide: {}),
               work, "profile-sidebar-compact", 200, 600, dark: true)
    try render(SettingsView(), work, "profile-settings-wide", 1120, 740)
    try render(SettingsView(), work, "profile-settings-compact", 860, 600, dark: true)
  }
}
