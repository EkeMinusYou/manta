import Foundation
import Testing
@testable import Manta

struct AgentResourceTests {
  let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let fm = FileManager.default
  let account = Account(provider: .codex, name: "sample")
  var shared: URL { root.appendingPathComponent(".agents/skills") }
  var resources: AgentResources { AgentResources(shared: shared, account: account, home: root) }
  func write(_ value: String, at file: URL) throws {
    try fm.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try value.write(to: file, atomically: true, encoding: .utf8)
  }

  @Test func completionsAreScopedAndOnlyRequestedBodyIsAttached() throws {
    defer { try? fm.removeItem(at: root) }
    try write("---\ndescription: >-\n  Test\n  changes\n---\nCOMMON_BODY", at: shared.appendingPathComponent("review/SKILL.md"))
    try write("CODEX_BODY", at: root.appendingPathComponent(".codex/skills/review/SKILL.md"))
    try write("FOREIGN", at: root.appendingPathComponent(".claude/skills/test/SKILL.md"))
    try fm.createSymbolicLink(at: shared.appendingPathComponent("z-duplicate"), withDestinationURL: shared.appendingPathComponent("review"))
    let skills = resources.skills()
    #expect(SharedSkill.matches("/", in: skills).map(\.command) == ["review", "codex:review"])
    #expect(SharedSkill.matches("/RE", in: skills).first?.summary == "Test changes")
    #expect(SharedSkill.matches("/review text", in: skills).isEmpty)
    let automatic = try SharedSkill.augment("hello", request: "hello", skills: skills)
    #expect(automatic.contains("Test changes") && !automatic.contains("_BODY"))
    let selected = try SharedSkill.augment("hello", request: "/codex:review run", skills: skills)
    #expect(selected.contains("CODEX_BODY") && !selected.contains("COMMON_BODY"))
    #expect(!selected.contains("FOREIGN"))
  }

  @Test func copyingAndMovingBundlesPreserveResourcesAndNeverOverwrite() throws {
    defer { try? fm.removeItem(at: root) }
    let folder = root.appendingPathComponent(".codex/skills/review")
    try write("test", at: folder.appendingPathComponent("SKILL.md"))
    try write("file", at: folder.appendingPathComponent("scripts/test"))
    let skill = try #require(resources.skills().first)
    try skill.share(in: shared, move: false)
    #expect(fm.contentsEqual(atPath: folder.path, andPath: shared.appendingPathComponent("review").path))
    #expect(throws: MantaError.self) { try skill.share(in: shared, move: false) }
    let other = root.appendingPathComponent("other")
    try skill.share(in: other, move: true) { item in try fm.moveItem(at: item, to: root.appendingPathComponent("trash")) }
    #expect(!fm.fileExists(atPath: folder.path))
    #expect(fm.fileExists(atPath: other.appendingPathComponent("review/scripts/test").path))
  }

  @Test func serverSharingAndProfileSelection() throws {
    defer { try? fm.removeItem(at: root) }
    let source = root.appendingPathComponent("private.json")
    let unsafe = MCPServer(name: "private", file: source, native: false,
                           entry: ["command": "tool", "env": ["TOKEN": "fixture"]])
    #expect(throws: MantaError.self) { try unsafe.share(to: resources.commonMCP) }
    let item = MCPServer(name: "sample", file: source, native: false, entry: ["command": "demo", "args": ["serve"]])
    try item.share(to: resources.commonMCP)
    #expect(throws: MantaError.self) { try item.share(to: resources.commonMCP) }
    let sharedItem = try #require(try MCPServer.read(resources.commonMCP, native: false, codex: nil).first)
    #expect(try resources.selectedServers(ResourcePreferences(), executable: root).isEmpty)
    let prefs = ResourcePreferences(enabledServers: [sharedItem.id])
    #expect(try resources.selectedServers(prefs, executable: root).first?.arguments == ["serve"])
    try fm.removeItem(at: resources.commonMCP)
    #expect(throws: MantaError.self) { try resources.selectedServers(prefs, executable: root) }
  }

  @Test func linkedAccountUsesOnlyItsOwnSkillsAndNativeMCPWins() throws {
    defer { try? fm.removeItem(at: root) }
    let cli = root.appendingPathComponent(".config/claude-work")
    let link = CLILink(provider: .claude, directory: cli, subject: "sample", label: "Work")
    let catalog = AgentResources(shared: shared, account: link.account(), home: root)
    try write("work", at: cli.appendingPathComponent("skills/work/SKILL.md"))
    try write("personal", at: root.appendingPathComponent(".claude/skills/personal/SKILL.md"))
    #expect(catalog.skills().map(\.name) == ["work"])
    let json = #"{"mcpServers":{"demo":{"command":"demo"}}}"#
    try write(json, at: catalog.commonMCP)
    try write(json, at: catalog.roots[0].1)
    var problems = [String]()
    let servers = catalog.servers(codex: nil, problems: &problems)
    #expect(problems.isEmpty)
    #expect(servers.count == 2)
    let individual = catalog.servers(codex: nil, problems: &problems, includeCommon: false)
    #expect(individual.map(\.file) == [catalog.roots[0].1])
    #expect(problems.isEmpty)
    let common = try #require(servers.first { !$0.native })
    let prefs = ResourcePreferences(enabledServers: [common.id])
    #expect(try catalog.selectedServers(prefs, executable: root).isEmpty)
  }

  @Test func externalLinkCanOnlyBeCopiedAndPrivateMCPStaysLocal() throws {
    defer { try? fm.removeItem(at: root) }
    let original = root.appendingPathComponent("original")
    try write("guide", at: original.appendingPathComponent("SKILL.md"))
    let folder = root.appendingPathComponent(".codex/skills")
    try fm.createDirectory(at: folder, withIntermediateDirectories: true)
    try fm.createSymbolicLink(at: folder.appendingPathComponent("guide"), withDestinationURL: original)
    let skill = try #require(resources.skills().first)
    #expect(!skill.canMove)
    #expect(throws: MantaError.self) { try skill.share(in: shared, move: true) { _ in Issue.record("Unexpected move") } }
    try skill.share(in: shared, move: false)
    #expect(fm.fileExists(atPath: original.path))
    for entry: WireObject in [
      ["url": "https://example.org/mcp?key=private"],
      ["command": "demo", "args": ["--token", "fixture"]],
      ["url": "https://example.org/mcp", "headers": ["Authorization": "fixture"]]
    ] {
      let server = MCPServer(name: "test", file: root, native: false, entry: entry)
      #expect(server.unsupported)
      #expect(throws: MantaError.self) { try server.share(to: resources.commonMCP) }
    }
  }

  @MainActor @Test func chatAndWorkerReceiveSkillsAndMCPWithoutExpandingHistory() async throws {
    defer { try? fm.removeItem(at: root) }
    let cli = root.appendingPathComponent("fake-codex")
    try write("SKILL_FIXTURE", at: shared.appendingPathComponent("review/SKILL.md"))
    try write(#"{"mcpServers":{"mcp_fixture":{"command":"demo"}}}"#, at: resources.commonMCP)
    let server = try #require(try MCPServer.read(resources.commonMCP, native: false, codex: nil).first)
    try write(#"""
    #!/bin/sh
    set -eu
    read -r init
    echo '{"id":1,"result":{}}'
    read -r ready
    read -r session
    printf '%s\n' "$session" | grep -q mcp_fixture
    echo '{"id":2,"result":{"thread":{"id":"example"}}}'
    read -r prompt
    printf '%s\n' "$prompt" | grep -q SKILL_FIXTURE
    echo '{"id":3,"result":{"turn":{"id":"turn"}}}'
    echo '{"method":"item/agentMessage/delta","params":{"threadId":"example","itemId":"a","delta":"verified"}}'
    echo '{"method":"turn/completed","params":{"threadId":"example","turn":{"status":"completed"}}}'
    """#, at: cli)
    try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: cli.path)
    let controller = ProfileController(root: root.appendingPathComponent("profiles-home"),
                                       skillDirectory: shared, executable: { _ in cli })
    defer { withExtendedLifetime(controller) {} }
    let store = try #require(controller.active)
    store.addAccount(account)
    let bot = try #require(store.addBot("Test", accountID: account.id))
    store.updateResources { $0.enabledServers.insert(server.id) }
    store.draft = "/review test"
    store.send()
    try await FlowTests().wait { store.turns.isEmpty }
    #expect(store.messages.last?.text == "verified")
    #expect(store.messages.first?.text == "/review test")
    let job = Job(botID: bot.id, project: .taskFolder, choice: bot.workerChoice, prompt: "/review task")
    store.dispatch(job)
    try await FlowTests().wait { store.turns.isEmpty }
    #expect(store.jobs.first?.status == "完了")
  }
}
