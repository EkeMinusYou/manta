import Foundation
import Testing
@testable import Manta

struct CronScheduleTests {
  private func date(_ string: String) throws -> Date {
    try #require(ISO8601DateFormatter().date(from: string))
  }

  @Test func timesAreStrictlyLaterAndFollowLocalCalendar() throws {
    let cases = [
      ("*/30 * * * *", "2026-12-29T09:00:00Z", "2026-12-29T09:30:00Z", "30分ごと"),
      ("0 */3 * * *", "2026-12-29T14:59:59Z", "2026-12-29T15:00:00Z", "3時間ごと"),
      ("0 9 * * 1,3,5", "2027-01-01T00:00:00Z", "2027-01-04T00:00:00Z", "毎週月・水・金曜 9:00"),
      ("0 9 1 * *", "2026-12-02T03:00:00Z", "2027-01-01T00:00:00Z", "毎月1日 9:00"),
      ("0 9 31 * *", "2027-01-31T00:00:00Z", "2027-03-31T00:00:00Z", "毎月31日 9:00"),
      ("0 9 29 2 *", "2027-01-31T00:00:00Z", "2028-02-29T00:00:00Z", "2月29日 9:00"),
      ("15 * * * *", "2026-12-29T09:14:59Z", "2026-12-29T09:15:00Z", "毎時15分"),
      ("0 9 * * 7", "2027-01-01T00:00:00Z", "2027-01-03T00:00:00Z", "毎週日曜 9:00"),
      ("0 9 1 * 3", "2027-01-02T00:00:00Z", "2027-01-06T00:00:00Z", "毎月1日または水曜 9:00"),
    ]
    for (expression, from, to, title) in cases {
      let rule = try #require(CronSchedule(expression))
      let entry = Automation(botID: "test", recurrence: .cron(rule), startsAt: try date(from), timeZone: "Asia/Tokyo")
      let expected = try date(to)
      #expect(entry.next(after: entry.startsAt) == expected)
      #expect(entry.intervalLabel == title)
    }
  }

  @Test func skipsNonexistentTimesAndRunsRepeatedHoursOnce() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try #require(TimeZone(identifier: "America/New_York"))
    let spring = try #require(CronSchedule("30 2 * * *"))
    let fall = try #require(CronSchedule("30 1 * * *"))
    let skipped = try spring.next(after: date("2027-03-14T05:00:00Z"), calendar: calendar)
    let repeated = try fall.next(after: date("2027-11-07T05:30:00Z"), calendar: calendar)
    #expect(try skipped == date("2027-03-15T06:30:00Z"))
    #expect(try repeated == date("2027-11-08T06:30:00Z"))
  }

  @Test func rejectsInvalidOrImpossibleExpressions() {
    for input in ["", "* * * *", "* * * * * run", "60 * * * *", "*/0 * * * *",
                  "*/90 * * * *", "0 0 30 2 *", "0 24 * * *", "0 0 * * 8", "1, * * * *",
                  "1-0 * * * *", "0 0 * 0 *", "0 1 * * -1", "1/ * * * *", "0 0 * * 2--3"] {
      #expect(CronSchedule(input) == nil)
    }
  }

  @Test func suggestionsUseLocalTimeAndRespectExplicitStart() throws {
    let now = try date("2027-01-01T00:04:10Z")
    var proposal = ScheduleSuggestion.Proposal(
      name: "確認", prompt: "状況を確認", start: "next", recurrence: "cron:*/15 9-17 * * 1-5")
    let zone = try #require(TimeZone(identifier: "Asia/Tokyo"))
    let first = try #require(ScheduleSuggestion(proposal, now: now, zone: zone))
    #expect(try first.startsAt == date("2027-01-01T00:15:00Z"))
    proposal.start = "2027-01-01 17:49"
    let later = try #require(ScheduleSuggestion(proposal, now: now, zone: zone))
    let entry = later.draft(from: "a", messageID: "b", in: [], mainBotID: "a")
    #expect(try entry.firstRun == date("2027-01-04T00:00:00Z"))
    proposal.recurrence = "cron:0 25 * * *"
    #expect(ScheduleSuggestion(proposal, now: now, zone: zone) == nil)
    #expect(try JSONDecoder().decode(Recurrence.self, from: Data(#""weekly""#.utf8)) == .weekly)
  }

  @MainActor @Test func chatProposalSurvivesReloadWithoutSchedulingUntilConfirmed() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let store = Store(home: home, opensMainChat: true)
    let account = Account(provider: .codex, name: "fixture")
    store.addAccount(account)
    #expect(store.setChatChoice(account.chatDefault))
    let id = store.mainBotID
    let request = try store.record(id, "user", "30分ごとに確認して")
    var turn = Turn(botID: id, jobID: nil, scheduled: nil)
    turn.requestID = request
    turn.output = turn.prefix
      + #"{"schedule":{"name":"確認","prompt":"状況を確認して","start":"next","recurrence":"cron:*/30 * * * *"}}"#
    store.turns[id] = turn
    store.finish(id, failure: nil)
    let restored = Store(home: home, opensMainChat: true)
    let original = try #require(restored.messages.first)
    restored.openSchedule(from: original, in: id)
    let entry = try #require(restored.editingSchedule)
    #expect(entry.intervalLabel == "30分ごと")
    #expect(restored.scheduler.automations.isEmpty)
    #expect(restored.saveSchedule(entry))
    #expect(restored.scheduler.automations.first?.nextRunAt == entry.startsAt)
  }

  @MainActor @Test func resumesOnlyOnceAfterMissedOccurrences() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let bot = Bot(id: "bot", name: "Bot", upkeepDays: 0)
    let start = try date("2027-01-01T00:00:00Z")
    let rule = try #require(Recurrence(rawValue: "cron:*/30 * * * *"))
    let entry = Automation(botID: bot.id, name: "確認", prompt: "確認して", recurrence: rule, startsAt: start)
    let scheduler = Scheduler(home: home)
    #expect(scheduler.save(entry))
    #expect(scheduler.automations.first?.nextRunAt == start)
    let resumed = Scheduler(home: home)
    for _ in 0..<2 {
      resumed.tick(bots: [bot], now: start.addingTimeInterval(7300), run: { _, id, _ in
        resumed.finish(id, result: "済")
      }, upkeep: { _ in })
    }
    #expect(resumed.runs.count == 1)
    #expect(resumed.automations.first?.nextRunAt == start.addingTimeInterval(9000))
  }
}
