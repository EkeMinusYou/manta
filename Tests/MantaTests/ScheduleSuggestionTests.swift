import Foundation
import Testing
@testable import Manta

@MainActor
struct ScheduleSuggestionTests {
  @Test func proposalsRemainPrivateInHistoryUntilSavedAndHaveOneStableLink() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, opensMainChat: true)
    let account = Account(provider: .codex, name: "test")
    store.addAccount(account)
    store.addBot("ミナ", accountID: account.id)
    let mina = try #require(store.bot)
    store.addBot("ソラ", accountID: account.id)
    let sora = try #require(store.bot)
    #expect(store.setChatChoice(account.chatDefault))
    store.navigate(.chat)
    let user = try store.record(Library.initialBotID, "user", "ミナに毎週金曜の週報をお願い")
    var turn = Turn(botID: Library.initialBotID, jobID: nil, scheduled: nil)
    turn.requestID = user
    let date = ScheduleSuggestion.localTime(in: .current).string(from: Date().addingTimeInterval(604_800))
    turn.output = turn.prefix
      + #"{"schedule":{"name":"週報","prompt":"先週との違いを報告","start":"\#(date)","recurrence":"weekly","owner":"ミナ"}}"#
      + "\n" + turn.prefix + #"{"project":"web","task":"run now","resultTitle":"not a result"}"#
    store.turns[Library.initialBotID] = turn
    store.finish(Library.initialBotID, failure: nil)
    #expect(store.pending.isEmpty && store.workItems.isEmpty && store.library.jobs.isEmpty)
    #expect(store.scheduler.automations.isEmpty)
    #expect(try store.history(mina.id).recent(limit: 10).isEmpty)
    let restored = Store(home: root, opensMainChat: true)
    let message = try #require(restored.messages.last)
    #expect(message.requestID == user && message.role == "assistant")
    #expect(!message.text.contains("MANTA["))
    let suggestion = try #require(message.suggestion)
    let original = try #require(restored.messages.first)
    let entry = suggestion.draft(from: Library.initialBotID, messageID: user, in: store.bots, mainBotID: store.mainBotID)
    #expect(entry.botID == mina.id && entry.project == nil)
    #expect(entry.recurrence == .weekly && entry.prompt == "先週との違いを報告")
    restored.openSchedule(from: original, in: Library.initialBotID)
    let proposed = try #require(restored.editingSchedule)
    #expect(proposed.botID == mina.id && proposed.source == entry.source)
    #expect(proposed.prompt == entry.prompt && proposed.startsAt == entry.startsAt)
    #expect(proposed.recurrence == .weekly && restored.scheduler.automations.isEmpty)
    restored.sheet = nil
    #expect(restored.setMainBot(sora.id))
    let afterSwitch = suggestion.draft(from: Library.initialBotID, messageID: user, in: restored.bots,
                                       mainBotID: restored.mainBotID)
    #expect(afterSwitch.botID == mina.id)
    #expect(restored.setMainBot(Library.initialBotID))
    let second = suggestion.draft(from: Library.initialBotID, messageID: user, in: store.bots, mainBotID: store.mainBotID)
    #expect(restored.saveSchedule(entry))
    #expect(!restored.saveSchedule(second))
    #expect(restored.scheduler.automations.count == 1)
    var updated = entry
    updated.botID = sora.id
    #expect(restored.saveSchedule(updated))
    let final = Store(home: root, opensMainChat: true)
    let saved = try #require(final.scheduler.automations.first)
    #expect(saved.botID == sora.id && saved.confirmedChoice == sora.main)
    #expect(saved.source == ScheduleSource(conversation: Library.initialBotID, message: user))
    #expect(try final.history(sora.id).recent(limit: 10).isEmpty)
    let source = try #require(saved.source)
    final.openSchedule(from: original, in: Library.initialBotID)
    #expect(final.page == .schedule(saved.id) && final.sheet == nil)
    final.showMessage(in: source.conversation, id: source.message)
    #expect(final.sourceMessageID == user && final.page == .chat)
    final.goBack()
    #expect(final.page == .schedule(saved.id))
  }

  @Test func manualReservationAndLaterSuggestionUseTheSameConversationAndRequest() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, opensMainChat: true)
    let account = Account(provider: .codex, name: "test")
    store.addAccount(account)
    let bot = try #require(store.addBot("ミナ", accountID: account.id))
    let user = Message(role: "user", text: "明日の確認")
    try store.history(Library.initialBotID).append(user)
    try store.history(bot.id).append(user)
    store.openSchedule(from: user, in: Library.initialBotID)
    var entry = try #require(store.editingSchedule)
    #expect(entry.botID == Library.initialBotID && entry.prompt == user.text)
    entry.name = "確認"
    entry.botID = bot.id
    #expect(store.saveSchedule(entry))
    store.sheet = nil
    let date = ScheduleSuggestion.localTime(in: .current).string(from: Date().addingTimeInterval(86400))
    let proposal = try #require(ScheduleSuggestion(.init(name: "再確認", prompt: "同じ確認", start: date, recurrence: "once")))
    let draft = proposal.draft(from: Library.initialBotID, messageID: user.id, in: store.bots, mainBotID: store.mainBotID)
    #expect(entry.source == draft.source)
    var duplicate = draft
    duplicate.botID = bot.id
    #expect(!store.saveSchedule(duplicate))
    store.openSchedule(from: user, in: bot.id)
    let distinct = try #require(store.editingSchedule)
    #expect(distinct.botID == bot.id && distinct.source != entry.source)
    #expect(store.scheduler.automations.count == 1)
  }

  @Test func creatingAMissingOwnerDoesNotReplaceTheScheduleOrPersonalDraft() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = Store(home: root, opensMainChat: true)
    store.draft = "書きかけ"
    store.editSchedule(Automation(botID: "", prompt: "一度だけ作成"))
    let id = try #require(store.editingSchedule?.id)
    let bot = try #require(store.addBot("新しい担当", open: false))
    #expect(store.page == .chat && store.sheet == .schedule)
    #expect(store.draft == "書きかけ" && store.selected == Library.initialBotID)
    #expect(store.editingSchedule?.id == id && store.editingSchedule?.prompt == "一度だけ作成")
    #expect(store.bots.contains(where: { $0.id == bot.id }))
    #expect(store.scheduler.automations.isEmpty && store.turns.isEmpty)
  }

  @Test func localTimeIsStrictAndNamedOwnersMustBeUnambiguous() throws {
    let zone = try #require(TimeZone(identifier: "Asia/Tokyo"))
    let today = Date(timeIntervalSince1970: 1_792_000_000)
    var value = ScheduleSuggestion.Proposal(name: "週報", prompt: "まとめて", start: "2027-01-08 09:00",
                                            recurrence: "weekly", owner: "ミナ")
    let bots = [Bot(id: "mina", name: "ミナ"), Bot(id: "sora", name: "ソラ")]
    let named = try #require(ScheduleSuggestion(value, now: today, zone: zone))
    #expect(named.draft(from: "sora", messageID: "message", in: bots,
                        mainBotID: "another").botID.isEmpty)
    #expect(named.draft(from: "sora", messageID: "message", in: bots,
                        mainBotID: "sora").botID == "mina")
    #expect(named.draft(from: "sora", messageID: "message",
                        in: bots + [Bot(id: "other", name: "ミナ")], mainBotID: "sora").botID.isEmpty)
    value.owner = "不明"
    let unknown = try #require(ScheduleSuggestion(value, now: today, zone: zone))
    #expect(unknown.draft(from: "sora", messageID: "message", in: bots,
                           mainBotID: "sora").botID.isEmpty)
    value.owner = nil
    let draft = try #require(ScheduleSuggestion(value, now: today, zone: zone))
    let proposed = draft.draft(from: "sora", messageID: "message", in: bots, mainBotID: "another")
    #expect(proposed.botID == "sora")
    #expect(proposed.calendar.component(.hour, from: proposed.startsAt) == 9)
    #expect(proposed.calendar.component(.weekday, from: proposed.startsAt) == 6)
    #expect(proposed.timeZone == zone.identifier)
    for invalid in ["2027-02-29 09:00", "2026-01-01 00:00", "2027-01-11 29:10", "tomorrow", ""] {
      value.start = invalid
      #expect(ScheduleSuggestion(value, now: today, zone: zone) == nil)
    }
    value.start = "2027-01-12 11:00"
    value.recurrence = "hourly"
    #expect(ScheduleSuggestion(value, now: today, zone: zone) == nil)
  }
}
