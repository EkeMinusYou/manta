import Foundation
import Testing

@testable import Manta

@MainActor
struct ProfileDeletionTests {
  private let fm = FileManager.default
  private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  private var trash: URL { root.appendingPathComponent("TestTrash") }

  @Test func deleteSwitchesAndSurvivesRestart() throws {
    defer { try? fm.removeItem(at: root) }
    let app = ProfileController(root: root, executable: { _ in nil })
    let first = try #require(app.current)
    let personal = try #require(app.active)
    try personal.saveSharedNote("private", note: .memory, expecting: "")
    #expect(app.replacement == nil)
    #expect(throws: MantaError.self) {
      try app.deleteCurrent(id: first.id, switchingTo: first.id) { _ in Issue.record("Unexpected move") }
    }
    try app.create(name: "Work", symbol: "briefcase")
    let work = try #require(app.active)
    let id = try #require(app.current?.id)
    try work.saveSharedNote("work", note: .memory, expecting: "")
    work.turns["test"] = Turn(botID: work.mainBotID, jobID: nil, scheduled: nil)
    #expect(throws: MantaError.self) {
      try app.deleteCurrent(id: id, switchingTo: first.id) { _ in Issue.record("Unexpected move") }
    }
    #expect(app.active === work)
    work.turns.removeAll()
    try app.deleteCurrent(id: id, switchingTo: first.id) { try fm.moveItem(at: $0, to: trash) }
    #expect(app.active === personal)
    #expect(app.stores[id] == nil)
    work.save()
    #expect(!fm.fileExists(atPath: work.home.path))
    #expect(try ProfileKnowledge.read(trash)[.memory] == "work")
    #expect(try ProfileKnowledge.read(personal.home)[.memory] == "private")
    let reopened = try ProfileCatalog(root: root)
    #expect(reopened.profiles == [first])
    #expect(reopened.activeID == first.id)
  }

  @Test func deletingLastProfileStartsFresh() throws {
    defer { try? fm.removeItem(at: root) }
    let app = ProfileController(root: root, executable: { _ in nil })
    let original = try #require(app.current)
    try app.active?.saveSharedNote("old", note: .memory, expecting: "")
    try app.deleteCurrent(id: original.id, switchingTo: nil) { try fm.moveItem(at: $0, to: trash) }
    let fresh = try #require(app.active)
    #expect(fresh.profileID != original.id)
    #expect(app.profiles.count == 1)
    #expect(try ProfileKnowledge.read(fresh.home)[.memory].isEmpty)
    #expect(try ProfileCatalog(root: root).activeID == fresh.profileID)
  }

  @Test func legacyRemovalPreservesRootAndCheckouts() throws {
    defer { try? fm.removeItem(at: root) }
    let checkout = root.appendingPathComponent("worktrees/job")
    try fm.createDirectory(at: checkout, withIntermediateDirectories: true)
    try Data().write(to: root.appendingPathComponent("other"))
    try Data().write(to: root.appendingPathComponent("MEMORY.md"))
    var index = try ProfileCatalog(root: root)
    let old = index.activeID
    let next = try index.create(name: "Other", symbol: "briefcase")
    try index.select(old)
    let warning = try index.deleteActive(id: old, switchingTo: next.id) { try fm.moveItem(at: $0, to: trash) }
    #expect(warning == nil)
    #expect(fm.fileExists(atPath: checkout.path))
    #expect(fm.fileExists(atPath: root.appendingPathComponent("other").path))
    #expect(fm.fileExists(atPath: trash.appendingPathComponent("MEMORY.md").path))
    #expect(try ProfileCatalog(root: root).profiles == [next])
  }

  @Test func refusesHomeReplacedWithLink() throws {
    defer { try? fm.removeItem(at: root) }
    var index = try ProfileCatalog(root: root)
    let first = try #require(index.profiles.first)
    let original = try index.home(for: first)
    let work = try index.create(name: "Work", symbol: "briefcase")
    let home = try index.home(for: work)
    try fm.moveItem(at: home, to: trash)
    try fm.createSymbolicLink(at: home, withDestinationURL: original)
    #expect(throws: MantaError.self) {
      _ = try index.deleteActive(id: work.id, switchingTo: first.id) { _ in Issue.record("Unexpected move") }
    }
    #expect(index.activeID == work.id)
    #expect(fm.fileExists(atPath: original.path))
  }

  @Test func staleDeletionIsRejectedAndTrashFailureKeepsFiles() throws {
    defer { try? fm.removeItem(at: root) }
    var index = try ProfileCatalog(root: root)
    let next = index.activeID
    let work = try index.create(name: "Work", symbol: "briefcase")
    let home = try index.home(for: work)
    var stale = index
    try index.update(id: work.id, name: "Renamed", symbol: work.symbol)
    #expect(throws: MantaError.self) {
      _ = try stale.deleteActive(id: work.id, switchingTo: next) { _ in Issue.record("Unexpected move") }
    }
    let warning = try index.deleteActive(id: work.id, switchingTo: next) { _ in throw CocoaError(.fileWriteNoPermission) }
    #expect(warning?.contains(home.path) == true)
    #expect(fm.fileExists(atPath: home.path))
    #expect(try ProfileCatalog(root: root).activeID == next)
  }
}
