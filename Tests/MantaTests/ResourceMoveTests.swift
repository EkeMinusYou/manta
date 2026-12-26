import Foundation
import Testing
@testable import Manta

extension AgentResourceTests {
  @Test(arguments: ["first", "last", "only", "middle"])
  func movePreservesOtherJSONCEntries(position: String) throws {
    defer { try? fm.removeItem(at: root) }
    let file = root.appendingPathComponent("opencode.jsonc")
    let target = #""demo":{"command":["tool","arg{a}"],"type":"local"}"#
    let before = #""keep":{"url":"https://example.org/keep"}"#
    let after = #""another":{"command":["other"]}"#
    let items = ["first": [target, after], "last": [before, target], "only": [target],
                 "middle": [before, target, after]][position]!
    let original = "{\n// preserved\n\"mcp\":{\(items.joined(separator: ", "))},\"demo\":{\"other\":true}}"
    try write(original, at: file)
    let server = try #require(try MCPServer.read(file, native: false, codex: nil).first { $0.name == "demo" })
    try server.move(to: resources.commonMCP, codex: nil)
    let updated = try String(contentsOf: file, encoding: .utf8)
    #expect(updated.contains("// preserved"))
    #expect(updated.contains(#""demo":{"other":true}"#))
    #expect(!updated.contains(target))
    for entry in items where entry != target { #expect(updated.contains(entry)) }
    let results = try MCPServer.read(resources.commonMCP, native: false, codex: nil)
    #expect(results.count == 1 && server.matches(results[0]))
  }

  @Test func alreadyCopiedConnectionCanBeMovedWithoutChangingSharedFile() throws {
    defer { try? fm.removeItem(at: root) }
    let file = root.appendingPathComponent(".claude.json")
    try write(#"{"mcpServers":{"demo":{"command":"tool"}},"other":42}"#, at: file)
    let item = try #require(try MCPServer.read(file, native: true, codex: nil).first)
    try item.share(to: resources.commonMCP)
    try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    let copy = try Data(contentsOf: resources.commonMCP)
    try item.move(to: resources.commonMCP, codex: nil)
    #expect(try Data(contentsOf: resources.commonMCP) == copy)
    #expect(try fm.attributesOfItem(atPath: file.path)[.posixPermissions] as? Int == 0o600)
    #expect(try String(contentsOf: file, encoding: .utf8) == #"{"mcpServers":{},"other":42}"#)
  }

  @Test func rejectsConflictsAndStaleOrLinkedSources() throws {
    defer { try? fm.removeItem(at: root) }
    let file = root.appendingPathComponent("config.json")
    let original = #"{"mcpServers":{"demo":{"command":"tool"}}}"#
    let changed = #"{"mcpServers":{"demo":{"command":"another"}}}"#
    try write(original, at: file)
    let item = try #require(try MCPServer.read(file, native: true, codex: nil).first)
    try write(changed, at: resources.commonMCP)
    #expect(throws: MantaError.self) { try item.move(to: resources.commonMCP, codex: nil) }
    #expect(try String(contentsOf: file, encoding: .utf8) == original)
    try write(changed, at: file)
    #expect(throws: MantaError.self) { try item.move(to: resources.commonMCP, codex: nil) }
    try fm.removeItem(at: file)
    try fm.createSymbolicLink(at: file, withDestinationURL: resources.commonMCP)
    #expect(!item.canMove)
    #expect(throws: MantaError.self) { try item.move(to: resources.commonMCP, codex: nil) }
    #expect(try String(contentsOf: resources.commonMCP, encoding: .utf8) == changed)
  }

  @Test func alreadyCopiedSkillMovesOnlyWhenIdentical() throws {
    defer { try? fm.removeItem(at: root) }
    let file = root.appendingPathComponent(".codex/skills/demo/SKILL.md")
    try write("demo", at: file)
    let skill = try #require(resources.skills().first)
    try skill.share(in: shared, move: false)
    try write("changed", at: file)
    #expect(throws: MantaError.self) {
      try skill.share(in: shared, move: true) { _ in Issue.record("Changed source removed") }
    }
    try write("demo", at: file)
    try skill.share(in: shared, move: true) { try fm.moveItem(at: $0, to: root.appendingPathComponent("trash")) }
    #expect(!fm.fileExists(atPath: file.path))
    #expect(try String(contentsOf: shared.appendingPathComponent("demo/SKILL.md"), encoding: .utf8) == "demo")
  }

  @Test func moveUsingInstalledCodexInTemporaryHome() throws {
    guard let codex = Workspace.executable(.codex) else { return }
    defer { try? fm.removeItem(at: root) }
    let file = root.appendingPathComponent(".codex/config.toml")
    try write("""
      # preserve this
      model = "fixture"
      [mcp_servers.demo]
      command = "fake-test-server"
      [mcp_servers.keep]
      command = "other"
      """, at: file)
    let item = try #require(try MCPServer.read(file, native: false, codex: codex).first { $0.name == "demo" })
    try item.move(to: resources.commonMCP, codex: codex)
    #expect(try MCPServer.read(file, native: false, codex: codex).map(\.name) == ["keep"])
    #expect(try String(contentsOf: file, encoding: .utf8).contains("# preserve this"))
  }
}
