import Foundation
import Testing
@testable import Manta

@MainActor
struct ChatDeliveryTests {
  private func image() throws -> ChatImage {
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
    return try ChatImage(data: #require(Data(base64Encoded: png)))
  }

  @Test func draftsStayWithBotAndFailedSendLeavesNoCopies() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let id = store.selected
    let picture = try image()
    store.draftImages = [picture]
    store.addBot("別の担当")
    #expect(store.draftImages.isEmpty)
    store.selected = id
    #expect(store.draftImages.first?.id == picture.id)
    store.send()
    #expect(store.error != nil)
    #expect(store.draftImages.count == 1)
    let directory = store.folder(id).appendingPathComponent("attachments")
    #expect(try FileManager.default.contentsOfDirectory(atPath: directory.path).isEmpty)
    let outside = root.appendingPathComponent("elsewhere")
    try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
    try FileManager.default.removeItem(at: directory)
    try FileManager.default.createSymbolicLink(at: directory, withDestinationURL: outside)
    #expect(throws: MantaError.self) { try picture.save(in: store.folder(id)) }
    #expect(try FileManager.default.contentsOfDirectory(atPath: outside.path).isEmpty)
  }

  @Test func interruptPrioritizesNewMessageAndPreservesQueuedImages() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in nil })
    let id = store.selected
    store.turns[id] = Turn(botID: id, jobID: nil, scheduled: nil)
    store.draftImages = [try image()]
    store.send()
    #expect(store.turns[id]?.cancelled == false)
    #expect(store.draftImages.isEmpty)
    store.draft = "先に確認"
    store.send(interrupt: true)
    #expect(store.turns[id]?.cancelled == true)
    #expect(store.outbox[id]?.first?.text == "先に確認")
    #expect(store.outbox[id]?.last?.images.count == 1)
    store.finish(id, failure: "中断")
    #expect(store.outbox[id]?.count == 2)
    #expect(store.error != nil)
  }

  @Test func queuedImageSurvivesChangingBotAndReloadingHistory() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let cli = root.appendingPathComponent("fixture")
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, executable: { _ in cli })
    let account = Account(provider: .codex, name: "sample")
    store.addAccount(account)
    let bot = try #require(store.addBot("開発", accountID: account.id))
    try #"""
    #!/bin/sh
    set -eu
    read -r init
    echo '{"id":1,"result":{}}'
    read -r ready
    read -r session
    echo '{"id":2,"result":{"thread":{"id":"example"}}}'
    read -r prompt
    printf '%s\n' "$prompt" | grep -q localImage
    echo '{"id":3,"result":{"turn":{"id":"turn"}}}'
    echo '{"method":"item/agentMessage/delta","params":{"threadId":"example","itemId":"a","delta":"受信しました"}}'
    echo '{"method":"turn/completed","params":{"threadId":"example","turn":{"status":"completed"}}}'
    """#.write(to: cli, atomically: true, encoding: .utf8)
    try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: cli.path)
    let attachment = try image()
    store.turns[bot.id] = Turn(botID: bot.id, jobID: nil, scheduled: nil)
    store.draftImages = [attachment]
    store.send()
    store.selected = store.mainBotID
    store.finish(bot.id, failure: nil)
    try await FlowTests().wait { store.turns[bot.id] == nil }
    #expect(store.outbox[bot.id]?.isEmpty == true)
    let restored = Store(home: root, executable: { _ in nil })
    #expect(restored.messages.isEmpty)
    restored.selected = bot.id
    let message = try #require(restored.messages.first { $0.role == "user" })
    let reference = try #require(MessageImageReference(line: message.text))
    let directory = MessageImageDirectory(profile: root, bot: restored.folder(bot.id))
    #expect(directory.thumbnail(reference, maxPixelSize: 128) != nil)
    #expect(restored.messages.last?.text == "受信しました")
  }
}
