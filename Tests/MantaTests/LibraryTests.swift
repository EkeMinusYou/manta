import Foundation
import Testing

@testable import Manta

@Test func legacyIsolation() throws {
  let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  defer { try? FileManager.default.removeItem(at: home) }
  for path in ["accounts/codex/work", "accounts/codex/private", "bots/first", "bots/second"] {
    try FileManager.default.createDirectory(
      at: home.appendingPathComponent(path), withIntermediateDirectories: true)
  }
  let original = Data(#"{"name":"Old","agent":"codex","account":"work"}"#.utf8)
  for id in ["first", "second"] {
    try original.write(to: home.appendingPathComponent("bots/\(id)/bot.json"))
  }
  var lib = try Library.load(home)
  #expect(lib.accounts.count == 2)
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
