import Foundation
import Testing

@testable import Manta

@Test func legacyIsolation() throws {
  let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  defer { try? FileManager.default.removeItem(at: home) }
  for path in [
    "accounts/codex/work", "accounts/codex/private", "bots/first", "bots/second", "projects/web",
  ] {
    try FileManager.default.createDirectory(
      at: home.appendingPathComponent(path), withIntermediateDirectories: true)
  }
  let original = Data(#"{"name":"Old","agent":"codex","account":"work"}"#.utf8)
  for id in ["first", "second"] {
    try original.write(to: home.appendingPathComponent("bots/\(id)/bot.json"))
  }
  try JSONEncoder().encode(Project(path: "/work/web"))
    .write(to: home.appendingPathComponent("projects/web/project.json"))
  var lib = try Library.load(home)
  #expect(lib.accounts.count == 2)
  #expect(lib.bots.allSatisfy { $0.upkeepDays == 1 })
  #expect(lib.bots.map(\.projectIDs) == [["/work/web"], ["/work/web"]])
  let choice = lib.bots[0].main
  #expect(try lib.account(choice, for: "first", home: home).id == "codex/work")
  #expect(throws: MantaError.self) {
    try lib.account(Choice(accountID: "codex/private"), for: "first", home: home)
  }
  lib.bots[0].allowed = []
  try lib.save(home)
  let loaded = try Library.load(home)
  #expect(throws: MantaError.self) { try loaded.account(choice, for: "first", home: home) }
  #expect(try loaded.account(choice, for: "second", home: home).id == "codex/work")
  #expect(try Data(contentsOf: home.appendingPathComponent("bots/first/bot.json")) == original)
  #expect(!Library.valid("../work"))
}

@Test @MainActor func nativeMigrationKeepsOldAssignmentsWithoutGrantingNewOnes() throws {
  let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  defer { try? FileManager.default.removeItem(at: home) }
  try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
  let original = """
    {
      "accounts": [], "projects": [{"path":"/work/web"}], "jobs": [], "upkeep": {},
      "sessions": {},
      "bots": [
        {"id":"legacy","name":"旧版","allowed":[],"main":{"accountID":"","model":"","mode":""},
         "worker":{"accountID":"","model":"","mode":""},"upkeepDays":0},
        {"id":"explicit","name":"新規","allowed":[],"main":{"accountID":"","model":"","mode":""},
         "worker":{"accountID":"","model":"","mode":""},"upkeepDays":0,"projectIDs":[]}
      ]
    }
    """
  try Data(original.utf8).write(to: home.appendingPathComponent("native.json"))
  let store = Store(home: home)
  #expect(store.projects(for: "legacy") == [Project(path: "/work/web")])
  #expect(store.projects(for: "explicit").isEmpty)
  #expect(store.addProject(URL(fileURLWithPath: "/work/api", isDirectory: true)))
  store.addBot("別の Bot")
  let newBot = try #require(store.bot)
  let restored = Store(home: home)
  #expect(restored.projects.map(\.id) == ["/work/web", "/work/api"])
  #expect(restored.projects(for: "legacy").map(\.id) == ["/work/web"])
  #expect(restored.projects(for: "explicit").isEmpty)
  #expect(restored.projects(for: newBot.id).isEmpty)
}
