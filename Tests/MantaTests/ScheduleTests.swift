import Foundation
import Testing
@testable import Manta

@MainActor
struct ScheduleTests {
    private let bot = Bot(id: "schedule-test", name: "Schedule", upkeepDays: 0)

    @Test func scheduleSummaryUsesTheReservationTimeZoneAndActualNextRun() throws {
        let tokyo = try #require(TimeZone(identifier: "Asia/Tokyo"))
        let now = try date("2026-12-17T12:00:00Z")
        let friday = try date("2026-12-17T15:15:00Z")
        var entry = Automation(botID: bot.id, startsAt: friday, timeZone: tokyo.identifier, nextRunAt: friday)
        #expect(entry.scheduleText(now: now, local: tokyo) == "明日 0:15  ·  1回のみ")
        entry.recurrence = .weekly
        #expect(entry.scheduleText(now: now, local: tokyo) == "毎週金曜 0:15")
        #expect(entry.scheduleText(now: now, local: .gmt).contains("Asia/Tokyo"))
        entry.nextRunAt = try date("2027-01-07T15:15:00Z")
        #expect(entry.scheduleText(now: now, local: tokyo).contains("2027/1/8"))
        entry.recurrence = .weekdays
        entry.nextRunAt = friday
        #expect(entry.scheduleText(now: now, local: tokyo) == "平日 0:15")
        #expect(entry.scheduleText(now: friday.addingTimeInterval(100), local: tokyo).contains("今日"))
    }

    @Test func oneTimeReservationSurvivesRestartWithoutRepeating() throws {
        try withHome { home in
            let scheduler = Scheduler(home: home)
            let now = try date("2026-12-21T08:30:00Z")
            #expect(scheduler.save(Automation(botID: bot.id, name: "Release", prompt: "manta-web のリリースを確認", startsAt: now)))
            scheduler.tick(bots: [bot], now: now, canRun: { _ in false }, run: { _, _, _ in
                Issue.record("The bot is busy")
            }, upkeep: { _ in Issue.record("Upkeep is disabled") })
            #expect(scheduler.runs.isEmpty)

            let reopened = Scheduler(home: home)
            reopened.tick(bots: [bot], now: now, run: { botID, runID, prompt in
                #expect(botID == bot.id)
                #expect(prompt == "manta-web のリリースを確認")
                reopened.finish(runID, result: "確認済み")
            }, upkeep: { _ in Issue.record("Upkeep is disabled") })

            let final = Scheduler(home: home)
            final.tick(bots: [bot], now: now.addingTimeInterval(120), run: { _, _, _ in
                Issue.record("A one-time reservation must not repeat")
            }, upkeep: { _ in Issue.record("Upkeep is disabled") })
            #expect(final.runs.count == 1)
            #expect(final.runs.first?.result == "確認済み")
            #expect(final.automations.first?.nextRunAt == nil)
        }
    }

    @Test func restartDoesNotRepeatAnInterruptedReservation() throws {
        try withHome { home in
            let scheduler = Scheduler(home: home)
            let now = try date("2026-12-21T08:30:00Z")
            #expect(scheduler.save(Automation(botID: bot.id, name: "Release", prompt: "Check the release", startsAt: now)))
            scheduler.tick(bots: [bot], now: now, run: { _, _, _ in }, upkeep: { _ in })
            #expect(scheduler.runs.first?.finishedAt == nil)

            let reopened = Scheduler(home: home)
            reopened.tick(bots: [bot], now: now, run: { _, _, _ in
                Issue.record("A previously dispatched reservation must not repeat")
            }, upkeep: { _ in })
            #expect(reopened.runs.first?.result == "Runtime の終了により中断しました")
        }
    }

    @Test func recurringReservationsKeepTheLocalTimeAndSkipMissedDuplicates() throws {
        try withHome { home in
            let scheduler = Scheduler(home: home)
            let saturday = try date("2026-12-19T00:00:00Z")
            let monday = try date("2026-12-21T00:00:00Z")
            let tuesday = try date("2026-12-22T00:00:00Z")
            let wednesday = try date("2026-12-23T00:00:00Z")
            #expect(scheduler.save(Automation(botID: bot.id, name: "Updates", prompt: "Review updates",
                                              recurrence: .weekdays, startsAt: saturday, timeZone: "Asia/Tokyo")))
            #expect(scheduler.automations.first?.nextRunAt == monday)
            scheduler.tick(bots: [bot], now: tuesday, run: { _, runID, _ in
                scheduler.finish(runID, result: "確認済み")
            }, upkeep: { _ in })
            scheduler.tick(bots: [bot], now: tuesday, run: { _, _, _ in
                Issue.record("Multiple missed dates must coalesce into one run")
            }, upkeep: { _ in })
            #expect(scheduler.runs.count == 1)
            #expect(scheduler.automations.first?.nextRunAt == wednesday)
        }
    }

    @Test func pausedAutomationDoesNotSuppressMemoryUpkeep() throws {
        try withHome { home in
            let scheduler = Scheduler(home: home)
            var bot = bot
            bot.upkeepDays = 1
            let now = try #require(Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 21, hour: 15)))
            let reservation = Automation(botID: bot.id, name: "Report", prompt: "Write report", startsAt: now, enabled: false)
            #expect(scheduler.save(reservation))
            var upkeepCount = 0
            scheduler.tick(bots: [bot], now: now, run: { _, _, _ in
                Issue.record("A paused reservation must not run")
            }, upkeep: { _ in upkeepCount += 1 })
            #expect(upkeepCount == 1)
            scheduler.setEnabled(true, for: reservation.id)
            scheduler.tick(bots: [bot], now: now, run: { _, runID, _ in
                scheduler.finish(runID, result: "完了")
            }, upkeep: { _ in upkeepCount += 1 })
            #expect(upkeepCount == 1)
            #expect(scheduler.runs.count == 1)
        }
    }

    @Test func corruptScheduleDoesNotGetOverwritten() throws {
        try withHome { home in
            let directory = home.appendingPathComponent("automations")
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
            let file = directory.appendingPathComponent("schedule.json")
            let corrupt = Data("invalid".utf8)
            try corrupt.write(to: file)
            let scheduler = Scheduler(home: home)
            #expect(scheduler.error != nil)
            #expect(!scheduler.save(Automation(botID: bot.id, name: "Report", prompt: "Write report")))
            #expect(try Data(contentsOf: file) == corrupt)
        }
    }

    private func withHome(_ operation: (URL) throws -> Void) throws {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: home) }
        try operation(home)
    }

    private func date(_ value: String) throws -> Date {
        try #require(ISO8601DateFormatter().date(from: value))
    }
}

extension ScheduleTests {
    @Test(arguments: [Recurrence.daily, .weekly])
    func dueTimesAreClaimedOnceEvenAcrossRestarts(recurrence: Recurrence) throws {
        try withHome { home in
            let first = try date("2026-12-21T00:00:00Z")
            let interval: TimeInterval = recurrence == .daily ? 86400 : 604800
            let initial = Scheduler(home: home)
            let entry = Automation(botID: bot.id, name: "Report", prompt: "報告", recurrence: recurrence,
                                   startsAt: first, timeZone: "Asia/Tokyo")
            #expect(initial.save(entry))
            for occurrence in 0...2 {
                let scheduler = Scheduler(home: home)
                let scheduledAt = first.addingTimeInterval(Double(occurrence) * interval)
                for offset in [-1.0, 0, 10] {
                    scheduler.tick(bots: [bot], now: scheduledAt.addingTimeInterval(offset), run: { _, id, _ in
                        #expect(offset == 0)
                        scheduler.finish(id, result: "報告済み")
                    }, upkeep: { _ in Issue.record("Unexpected upkeep") })
                }
                #expect(scheduler.runs.count == occurrence + 1)
                #expect(scheduler.runs.last?.scheduledAt == scheduledAt)
                #expect(scheduler.automations.first?.nextRunAt == scheduledAt.addingTimeInterval(interval))
            }
        }
    }
}
