import Foundation
import Combine

enum Recurrence: String, Codable, CaseIterable, Identifiable {
    case once, daily, weekdays, weekly

    var id: Self { self }

    var title: String {
        switch self {
        case .once: "1回のみ"
        case .daily: "毎日"
        case .weekdays: "平日"
        case .weekly: "毎週"
        }
    }

    func next(after date: Date, anchor: Date, calendar: Calendar) -> Date? {
        guard self != .once else { return nil }
        let time = calendar.dateComponents([.hour, .minute, .second], from: anchor)
        let weekdays: [Int]
        switch self {
        case .once, .daily: weekdays = []
        case .weekdays: weekdays = [2, 3, 4, 5, 6]
        case .weekly: weekdays = [calendar.component(.weekday, from: anchor)]
        }

        if weekdays.isEmpty {
            return calendar.nextDate(after: date, matching: time, matchingPolicy: .nextTime)
        }

        return weekdays.compactMap { weekday in
            var components = time
            components.weekday = weekday
            return calendar.nextDate(after: date, matching: components, matchingPolicy: .nextTime)
        }.min()
    }
}

struct Automation: Identifiable, Codable {
    var id = UUID().uuidString
    var botID: String
    var name = ""
    var prompt = ""
    var project: Project?
    var recurrence = Recurrence.once
    var startsAt = Date().addingTimeInterval(3600)
    var timeZone = TimeZone.current.identifier
    var enabled = true
    var nextRunAt: Date?

    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        return calendar
    }

    var firstRun: Date? {
        let weekday = calendar.component(.weekday, from: startsAt)
        if recurrence == .weekdays && (weekday == 1 || weekday == 7) {
            return next(after: startsAt)
        }
        return startsAt
    }

    func next(after date: Date) -> Date? {
        recurrence.next(after: date, anchor: startsAt, calendar: calendar)
    }
}

struct AutomationRun: Codable, Identifiable {
    var id = UUID().uuidString
    var automationID: String
    var botID: String
    var name: String
    var scheduledAt: Date
    var startedAt: Date
    var finishedAt: Date?
    var result: String?
}

private struct ScheduleState: Codable {
    var automations: [Automation] = []
    var runs: [AutomationRun] = []
    var upkeepDates: [String: Date] = [:]
}

@MainActor
final class Scheduler: ObservableObject {
    @Published private var state: ScheduleState
    @Published private(set) var error: String?
    private let directory: URL
    private let file: URL
    private let readable: Bool

    var automations: [Automation] { state.automations }
    var runs: [AutomationRun] { state.runs }

    init(home: URL) {
        directory = home.appendingPathComponent("automations", isDirectory: true)
        file = directory.appendingPathComponent("schedule.json")
        do {
            var saved: ScheduleState
            do {
                let data = try Data(contentsOf: file)
                saved = try JSONDecoder().decode(ScheduleState.self, from: data)
            } catch let failure as CocoaError where failure.code == .fileReadNoSuchFile {
                saved = ScheduleState()
            }
            for index in saved.runs.indices where saved.runs[index].finishedAt == nil {
                saved.runs[index].finishedAt = Date()
                saved.runs[index].result = "アプリ終了により中断しました"
            }
            state = saved
            readable = true
        } catch {
            state = ScheduleState()
            self.error = "予約を読み込めませんでした。\(error.localizedDescription)"
            readable = false
        }
    }

    @discardableResult
    func save(_ value: Automation) -> Bool {
        var automation = value
        automation.name = value.name.trimmingCharacters(in: .whitespacesAndNewlines)
        automation.prompt = value.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        automation.startsAt = Calendar.current.dateInterval(of: .minute, for: value.startsAt)?.start ?? value.startsAt
        guard !automation.name.isEmpty && !automation.prompt.isEmpty else { return false }

        var updated = state
        if let index = updated.automations.firstIndex(where: { $0.id == value.id }) {
            let prior = updated.automations[index]
            if prior.startsAt != automation.startsAt || prior.recurrence != value.recurrence || prior.timeZone != value.timeZone {
                automation.nextRunAt = automation.firstRun
            } else {
                automation.nextRunAt = prior.nextRunAt
            }
            if automation.nextRunAt == nil {
                automation.enabled = false
            }
            updated.automations[index] = automation
        } else {
            automation.nextRunAt = automation.firstRun
            updated.automations.append(automation)
        }
        return persist(updated)
    }

    func setEnabled(_ enabled: Bool, for id: String) {
        var updated = state
        guard let index = updated.automations.firstIndex(where: { $0.id == id }),
              updated.automations[index].nextRunAt != nil else { return }
        updated.automations[index].enabled = enabled
        persist(updated)
    }

    func remove(_ id: String) {
        var updated = state
        updated.automations.removeAll { $0.id == id }
        persist(updated)
    }

    func tick(
        bots: [Bot],
        now: Date = Date(),
        canRun: (String) -> Bool = { _ in true },
        run: (String, String, String) -> Void,
        upkeep: (String) -> Void
    ) {
        var busy = Set(state.runs.filter { $0.finishedAt == nil }.map(\.botID))
        let eligible = Set(bots.map(\.id))
        let due = state.automations
            .filter { $0.enabled && eligible.contains($0.botID) && ($0.nextRunAt.map { $0 <= now } ?? false) }
            .sorted { ($0.nextRunAt ?? now, $0.id) < ($1.nextRunAt ?? now, $1.id) }

        for automation in due {
            guard !busy.contains(automation.botID), canRun(automation.botID),
                  let date = automation.nextRunAt,
                  let index = state.automations.firstIndex(where: { $0.id == automation.id }) else { continue }
            var updated = state
            let entry = AutomationRun(automationID: automation.id, botID: automation.botID, name: automation.name,
                                      scheduledAt: date, startedAt: now)
            updated.runs.append(entry)
            updated.automations[index].nextRunAt = automation.next(after: now)
            if updated.automations[index].nextRunAt == nil {
                updated.automations[index].enabled = false
            }
            guard persist(updated) else { continue }
            busy.insert(automation.botID)
            run(automation.botID, entry.id, automation.prompt)
        }

        let calendar = Calendar.current
        guard let dailySlot = calendar.date(bySettingHour: 3, minute: 0, second: 0, of: now),
              now >= dailySlot else { return }
        for bot in bots where bot.upkeepDays > 0 {
            if let last = state.upkeepDates[bot.id],
               calendar.date(byAdding: .day, value: bot.upkeepDays, to: last).map({ $0 > dailySlot }) ?? true {
                continue
            }
            var updated = state
            updated.upkeepDates[bot.id] = dailySlot
            if persist(updated) {
                upkeep(bot.id)
            }
        }
    }

    func finish(_ runID: String, result: String) {
        var updated = state
        guard let index = updated.runs.firstIndex(where: { $0.id == runID && $0.finishedAt == nil }) else { return }
        updated.runs[index].finishedAt = Date()
        updated.runs[index].result = result
        persist(updated)
    }

    @discardableResult
    private func persist(_ updated: ScheduleState) -> Bool {
        guard readable else { return false }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                    attributes: [.posixPermissions: 0o700])
            try JSONEncoder().encode(updated).write(to: file, options: .atomic)
            state = updated
            error = nil
            return true
        } catch {
            self.error = "予約を保存できませんでした。\(error.localizedDescription)"
            return false
        }
    }
}
