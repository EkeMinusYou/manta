import Foundation
import Testing

@testable import Manta

struct ProfileCatalogTests {
  private let fm = FileManager.default

  @Test func freshCatalogCreatesSeparateHomesAndPersistsSelectionAndRename() throws {
    try withRoot { root in
      var catalog = try ProfileCatalog(root: root)
      let first = try #require(catalog.profiles.first)
      #expect(catalog.profiles == [first])
      #expect(catalog.activeID == first.id)
      #expect(first.name == "プライベート")
      #expect(!first.legacy)
      #expect(UUID(uuidString: first.id) != nil)
      let firstHome = try catalog.home(for: first)
      #expect(firstHome.path == root.appendingPathComponent("profiles/\(first.id)").path)
      #expect(fm.fileExists(atPath: firstHome.path))

      let work = try catalog.create(name: " 仕事 ", symbol: "1.circle.fill")
      let workHome = try catalog.home(for: work)
      #expect(workHome.path == root.appendingPathComponent("profiles/\(work.id)").path)
      #expect(firstHome != workHome)
      #expect(work.name == "仕事")
      #expect(catalog.activeID == work.id)
      #expect(fm.fileExists(atPath: workHome.path))
      #expect(try ProfileCatalog(root: root).activeID == work.id)

      try catalog.select(first.id)
      try catalog.update(id: work.id, name: "開発", symbol: "hammer.fill")
      let reopened = try ProfileCatalog(root: root)
      let renamed = try #require(reopened.profiles.last)
      #expect(reopened.activeID == first.id)
      #expect(renamed.id == work.id)
      #expect(renamed.name == "開発")
      #expect(renamed.symbol == "hammer.fill")
      #expect(try reopened.home(for: renamed) == workHome)
    }
  }

  @Test func nativeAndLegacyOnlyRootsKeepDataInPlace() throws {
    for name in ["native.json", "usage-claude.json"] {
      try withRoot { root in
        try fm.createDirectory(at: root, withIntermediateDirectories: false)
        let data = Data("existing bytes".utf8)
        let file = root.appendingPathComponent(name)
        try data.write(to: file)
        var catalog = try ProfileCatalog(root: root)
        let original = try #require(catalog.profiles.first)
        #expect(original.legacy)
        #expect(original.name == "既存")
        #expect(try catalog.home(for: original).path == root.path)
        #expect(try Data(contentsOf: file) == data)
        #expect(try fm.contentsOfDirectory(atPath: root.appendingPathComponent("profiles").path).isEmpty)

        let work = try catalog.create(name: "仕事", symbol: "briefcase")
        let workHome = try catalog.home(for: work)
        #expect(!fm.fileExists(atPath: workHome.appendingPathComponent(name).path))
        #expect(try Data(contentsOf: file) == data)
        #expect(try ProfileCatalog(root: root).activeID == work.id)
      }
    }
  }

  @Test func unrelatedRootEntriesDoNotIdentifyALegacyInstallation() throws {
    try withRoot { root in
      try fm.createDirectory(at: root, withIntermediateDirectories: false)
      let incidental = root.appendingPathComponent(".DS_Store")
      try Data().write(to: incidental)
      let catalog = try ProfileCatalog(root: root)
      #expect(catalog.profiles.first?.legacy == false)
      #expect(fm.fileExists(atPath: incidental.path))
    }
  }

  @Test func missingCatalogAndHomesAreNeverRecreated() throws {
    try withRoot { root in
      try fm.createDirectory(at: root, withIntermediateDirectories: false)
      let oldSettings = root.appendingPathComponent("settings.json")
      try Data("{}".utf8).write(to: oldSettings)
      var catalog = try ProfileCatalog(root: root)
      let legacy = try #require(catalog.profiles.first)
      let file = root.appendingPathComponent("profiles.json")
      try fm.removeItem(at: file)
      #expect(throws: MantaError.self) { try ProfileCatalog(root: root) }
      #expect(!fm.fileExists(atPath: file.path))
      #expect(fm.fileExists(atPath: oldSettings.path))
      #expect(throws: MantaError.self) { try catalog.select(legacy.id) }
    }
    try withRoot { root in
      var catalog = try ProfileCatalog(root: root)
      let first = try #require(catalog.profiles.first)
      let home = try catalog.home(for: first)
      let file = root.appendingPathComponent("profiles.json")
      let original = try Data(contentsOf: file)
      try fm.removeItem(at: home)
      #expect(throws: MantaError.self) { try ProfileCatalog(root: root) }
      #expect(throws: MantaError.self) { try catalog.home(for: first) }
      #expect(throws: MantaError.self) { try catalog.create(name: "新規", symbol: "person") }
      #expect(!fm.fileExists(atPath: home.path))
      #expect(try Data(contentsOf: file) == original)
    }
  }

  @Test func unsupportedAndMalformedCatalogsRemainUnchanged() throws {
    try withRoot { root in
      _ = try ProfileCatalog(root: root)
      let file = root.appendingPathComponent("profiles.json")
      let valid = try Data(contentsOf: file)
      let object = try #require(JSONSerialization.jsonObject(with: valid) as? [String: Any])
      let rows = try #require(object["profiles"] as? [[String: Any]])
      var invalidID = try #require(rows.first)
      invalidID["id"] = "../other"
      let changes: [[String: Any]] = [
        ["profiles": [invalidID], "activeID": "../other"],
        ["activeID": "missing"],
        ["version": 2],
        ["profiles": rows + rows],
      ]
      let invalid = try changes.map { change in
        try JSONSerialization.data(withJSONObject: object.merging(change) { _, value in value })
      }

      for data in [Data("{".utf8)] + invalid {
        try data.write(to: file, options: .atomic)
        #expect(throws: MantaError.self) { try ProfileCatalog(root: root) }
        #expect(try Data(contentsOf: file) == data)
      }
    }
  }

  @Test func refusesLinksAtTheRootCatalogAndProfileHomes() throws {
    try withRoot { root in
      let target = root.deletingLastPathComponent().appendingPathComponent("target")
      try fm.createDirectory(at: target, withIntermediateDirectories: false)
      try fm.createSymbolicLink(at: root, withDestinationURL: target)
      #expect(throws: MantaError.self) { try ProfileCatalog(root: root) }
      #expect(try fm.contentsOfDirectory(atPath: target.path).isEmpty)
    }
    try withRoot { root in
      try fm.createDirectory(at: root, withIntermediateDirectories: false)
      let missing = root.appendingPathComponent("missing")
      let file = root.appendingPathComponent("profiles.json")
      try fm.createSymbolicLink(at: file, withDestinationURL: missing)
      #expect(throws: MantaError.self) { try ProfileCatalog(root: root) }
      #expect(!fm.fileExists(atPath: missing.path))
      #expect(try fm.destinationOfSymbolicLink(atPath: file.path) == missing.path)
    }
    try withRoot { root in
      var catalog = try ProfileCatalog(root: root)
      let first = try #require(catalog.profiles.first)
      let second = try catalog.create(name: "仕事", symbol: "briefcase")
      let firstHome = try catalog.home(for: first)
      let secondHome = try catalog.home(for: second)
      try fm.removeItem(at: secondHome)
      try fm.createSymbolicLink(at: secondHome, withDestinationURL: firstHome)
      #expect(throws: MantaError.self) { try catalog.home(for: second) }
      #expect(throws: MantaError.self) { try ProfileCatalog(root: root) }
    }
  }

  @Test func refusesLinksInManagedDataPaths() throws {
    try withRoot { root in
      var catalog = try ProfileCatalog(root: root)
      let first = try #require(catalog.profiles.first)
      let second = try catalog.create(name: "仕事", symbol: "briefcase")
      let home = try catalog.home(for: first)
      let other = try catalog.home(for: second)
      let target = other.appendingPathComponent("SOUL.md")
      try Data("other profile".utf8).write(to: target)
      for path in [
        "SOUL.md", "native.json", "services.json", "accounts",
        "accounts/codex/work/auth.json", "automations/schedule.json",
        "bots/assistant", "bots/assistant/bot.json", "chat/manta-history.sqlite3",
        "projects/project/project.json", "worktrees",
      ] {
        let link = home.appendingPathComponent(path)
        try fm.createDirectory(at: link.deletingLastPathComponent(), withIntermediateDirectories: true)
        try fm.createSymbolicLink(at: link, withDestinationURL: target)
        #expect(throws: MantaError.self) { try catalog.home(for: first) }
        #expect(throws: MantaError.self) { try ProfileCatalog(root: root) }
        try fm.removeItem(at: link)
      }
      #expect(try Data(contentsOf: target) == Data("other profile".utf8))
      #expect(try catalog.home(for: first) == home)
    }
  }

  @Test func invalidEditsAndStaleCopiesCannotOverwriteCatalog() throws {
    try withRoot { root in
      var current = try ProfileCatalog(root: root)
      var stale = current
      let first = try #require(current.profiles.first)
      let second = try current.create(name: "仕事", symbol: "briefcase")
      let file = root.appendingPathComponent("profiles.json")
      let original = try Data(contentsOf: file)

      #expect(throws: MantaError.self) { try stale.select(first.id) }
      #expect(throws: MantaError.self) { try current.select("missing") }
      #expect(throws: MantaError.self) { try current.update(id: second.id, name: " ", symbol: "briefcase") }
      #expect(throws: MantaError.self) { try current.create(name: "別", symbol: "../person") }
      #expect(current.profiles == [first, second])
      #expect(current.activeID == second.id)
      #expect(try Data(contentsOf: file) == original)
    }
  }

  private func withRoot(_ body: (URL) throws -> Void) throws {
    let parent = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try fm.createDirectory(at: parent, withIntermediateDirectories: false)
    defer { try? fm.removeItem(at: parent) }
    try body(parent.appendingPathComponent("home", isDirectory: true))
  }
}
