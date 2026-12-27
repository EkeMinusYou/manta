import Foundation
import Testing

@testable import Manta

@MainActor
struct RuntimeTests {
  private let root = FileManager.default.temporaryDirectory.appendingPathComponent(
    UUID().uuidString)
  private func cleanup() { try? FileManager.default.removeItem(at: root) }

  @Test func reconnectKeepsPermissionCallbackAndDoesNotRecoverLiveWork() throws {
    defer { cleanup() }
    let profiles = ProfileController(root: root, executable: { _ in nil })
    let host = RuntimeHost(profiles: profiles, source: root)
    let owner = try #require(profiles.active)
    let profile = try #require(profiles.current)
    let bot = owner.selected
    let account = Account(provider: .codex, name: "test")
    owner.addAccount(account)
    try #require(owner.setChatChoice(account.chatDefault))
    var turn = Turn(botID: bot, jobID: nil, scheduled: nil, choice: account.chatDefault)
    turn.output = "progress"
    owner.turns[bot] = turn
    var replies = [Int?]()
    let item = Approval(
      botID: bot, detail: "permission", options: ["ok"],
      action: .permission(key: bot, nonce: turn.nonce) { replies.append($0) })
    owner.pending = [item]
    let request = RuntimeRequest(operation: .connect)
    let data = try PropertyListEncoder().encode(host.handle(request))
    let reply = try PropertyListDecoder().decode(RuntimeReply.self, from: data)
    let mirror = Store(home: owner.home, runtime: RuntimeSocket(root: root), profile: profile)
    mirror.reflect(try #require(reply.states[profile.id]))
    #expect(mirror.streaming == "progress")
    #expect(mirror.pending.first?.id == item.id)
    #expect(!host.canUpdate)
    let poll = RuntimeRequest(operation: .poll, revisions: [profile.id: mirror.runtimeRevision])
    #expect(host.handle(poll).states.isEmpty)
    let answer = RuntimeRequest(
      operation: .perform(profile.id, "", .approvals, .answer(item.id, 0)))
    #expect(host.handle(answer).problem == nil)
    #expect(host.handle(answer).problem != nil)
    #expect(replies == [0])
    #expect(host.handle(poll).states[profile.id]?.pending?.isEmpty == true)
    #expect(!host.canUpdate)
    owner.turns.removeAll()
    #expect(host.canUpdate)
  }

  @Test func updateWaitsForBackgroundProfileAndQueuedMessages() throws {
    defer { cleanup() }
    let profiles = ProfileController(root: root, executable: { _ in nil })
    let host = RuntimeHost(profiles: profiles, source: root)
    let original = try #require(profiles.active)
    let id = original.selected
    original.outbox[id] = [OutgoingChat(text: "pending", images: [], reply: nil, choice: Choice())]
    try profiles.create(name: "second", symbol: "person.crop.circle")
    #expect(profiles.active !== original)
    #expect(!host.canUpdate)
    original.outbox.removeAll()
    original.worktreeCleanupActivity = .manual
    #expect(!host.canUpdate)
    original.worktreeCleanupActivity = nil
    #expect(host.canUpdate)
    let mismatch = RuntimeRequest(
      version: 99, operation: .perform(original.profileID!, id, .chat, .addBot("bad", "")))
    #expect(host.handle(mismatch).problem != nil)
    #expect(original.bots.count == 1)
  }

  @Test func exclusiveOwnerAndStaleSocketRecovery() throws {
    defer { cleanup() }
    let socket = RuntimeSocket(root: root)
    let first = try socket.listenExclusively()
    defer { close(first.fd) }
    #expect(throws: MantaError.self) { try socket.listenExclusively() }
    close(first.lock)
    let next = try socket.listenExclusively()
    close(next.fd)
    close(next.lock)
  }
}
