import Foundation
import Combine

enum Recurrence: RawRepresentable, Codable, Hashable, Identifiable {
    case once, daily, weekdays, weekly, cron(CronSchedule)

    static let presets: [Self] = [.once, .daily, .weekdays, .weekly]

    init?(rawValue: String) {
        switch rawValue {
        case "once": self = .once
        case "daily": self = .daily
        case "weekdays": self = .weekdays
        case "weekly": self = .weekly
        default:
            guard rawValue.hasPrefix("cron:"), let rule = CronSchedule(String(rawValue.dropFirst(5))) else { return nil }
            self = .cron(rule)
        }
    }

    var rawValue: String {
        switch self {
        case .once: "once"
        case .daily: "daily"
        case .weekdays: "weekdays"
        case .weekly: "weekly"
        case .cron(let rule): "cron:" + rule.expression
        }
    }

    var id: Self { self }

    var title: String {
        switch self {
        case .once: "1回のみ"
        case .daily: "毎日"
        case .weekdays: "平日"
        case .weekly: "毎週"
        case .cron(let rule): rule.title
        }
    }

    func next(after date: Date, anchor: Date, calendar: Calendar) -> Date? {
        guard self != .once else { return nil }
        let time = calendar.dateComponents([.hour, .minute, .second], from: anchor)
        let weekdays: [Int]
        switch self {
        case .cron(let rule): return rule.next(after: date, calendar: calendar)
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
    var pauseReason: String?
    var confirmedChoice: Choice?
    var source: ScheduleSource?
    static let permissionChange = "担当のアカウント、モデルまたは権限が変わりました。次回の設定を確認して再開してください。"

    var assigned: Bool { !botID.isEmpty }

    func choice(for bot: Bot) -> Choice {
        project == nil ? bot.main : bot.workerChoice
    }

    mutating func unassign() {
        botID = ""
        confirmedChoice = nil
        enabled = false
        pauseReason = "担当が外れたため停止中です。担当を選び、内容を確認して再開してください。"
    }

    var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZone) ?? .current
        return calendar
    }

    var firstRun: Date? {
        if case .cron = recurrence { return next(after: startsAt.addingTimeInterval(-1)) }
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
    // A past occurrence is independent of subsequent edits to the reservation or the bot.
    var botName: String?
    var choice: Choice?
    var prompt: String?
    var project: Project?
    var originMessageID: String?
    var outcome: WorkOutcome?

    var workID: String { "run/" + id }
}

struct ScheduleState: Codable {
    var automations: [Automation] = []
    var runs: [AutomationRun] = []
    var upkeepDates: [String: Date] = [:]
}

@MainActor
final class Scheduler: ObservableObject {
    private(set) var revision: UInt64 = 0
    @Published private(set) var state: ScheduleState {
        didSet { revision &+= 1 }
    }
    @Published private(set) var error: String?
    private let directory: URL
    private let file: URL
    let readable: Bool

    var automations: [Automation] { state.automations }
    var runs: [AutomationRun] { state.runs }

    weak var mirror: Store?

    func reflect(_ value: ScheduleState?, problem: String?) {
        if let value { state = value }
        if error != problem { error = problem }
    }

    init(home: URL, mirrorOnly: Bool = false) {
        directory = home.appendingPathComponent("automations", isDirectory: true)
        file = directory.appendingPathComponent("schedule.json")
        if mirrorOnly {
            state = ScheduleState()
            readable = false
            return
        }
        do {
            var saved: ScheduleState
            do {
                let data = try Data(contentsOf: file)
                saved = try JSONDecoder().decode(ScheduleState.self, from: data)
            } catch let failure as CocoaError where failure.code == .fileReadNoSuchFile {
                saved = ScheduleState()
            }
            let interrupted = saved.runs.contains { $0.finishedAt == nil }
            for index in saved.runs.indices where saved.runs[index].finishedAt == nil {
                saved.runs[index].finishedAt = Date()
                saved.runs[index].result = "Runtime の終了により中断しました"
                saved.runs[index].outcome = .interrupted
            }
            state = saved
            readable = true
            if interrupted { persist(saved) }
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

        if case .cron = automation.recurrence, automation.firstRun == nil {
            error = "実行できる日時がありません。チャットで繰り返し条件を変更してください。"
            return false
        }
        if let source = automation.source,
           state.automations.contains(where: { $0.id != automation.id && $0.source == source }) {
            error = "この発言から作った予約があります。スケジュールから確認してください。"
            return false
        }
        if !automation.assigned { automation.unassign() }
        else if automation.enabled { automation.pauseReason = nil }
        else if let prior = state.automations.first(where: { $0.id == value.id }),
            prior.botID != automation.botID || prior.project != automation.project {
            automation.pauseReason = nil
        }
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

    func setEnabled(_ enabled: Bool, for id: String, confirming choice: Choice? = nil) {
        var updated = state
        guard let index = updated.automations.firstIndex(where: { $0.id == id }),
              updated.automations[index].nextRunAt != nil,
              !enabled || updated.automations[index].assigned else { return }
        if enabled, let choice { updated.automations[index].confirmedChoice = choice }
        updated.automations[index].enabled = enabled
        updated.automations[index].pauseReason = nil
        persist(updated)
    }

    func pauseInvalidAssignments(_ reason: (Automation) -> String?) {
        var updated = state
        var changed = false
        for index in updated.automations.indices where updated.automations[index].enabled {
            guard let problem = reason(updated.automations[index]) else { continue }
            updated.automations[index].enabled = false
            updated.automations[index].pauseReason = problem
            changed = true
        }
        if changed { persist(updated) }
    }

    func attachOrigin(_ origin: String, to runID: String) {
        var updated = state
        guard let index = updated.runs.firstIndex(where: { $0.id == runID }),
              updated.runs[index].originMessageID == nil else { return }
        updated.runs[index].originMessageID = origin
        persist(updated)
    }

    func remove(_ id: String) {
        if let mirror { mirror.forward(.removeSchedule(id)); return }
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
        var reconciled = state
        var missing = false
        for index in reconciled.automations.indices {
            let reservation = reconciled.automations[index]
            if reservation.nextRunAt != nil, reservation.assigned, !eligible.contains(reservation.botID) {
                reconciled.automations[index].unassign()
                missing = true
            } else if reservation.enabled, let confirmed = reservation.confirmedChoice,
                      let bot = bots.first(where: { $0.id == reservation.botID }),
                      confirmed != reservation.choice(for: bot) || !bot.allowed.contains(confirmed.accountID) {
                reconciled.automations[index].enabled = false
                reconciled.automations[index].pauseReason = Automation.permissionChange
                missing = true
            }
        }
        if missing, !persist(reconciled) { return }
        let due = state.automations
            .filter { $0.enabled && eligible.contains($0.botID) && ($0.nextRunAt.map { $0 <= now } ?? false) }
            .sorted { ($0.nextRunAt ?? now, $0.id) < ($1.nextRunAt ?? now, $1.id) }

        for automation in due {
            guard let bot = bots.first(where: { $0.id == automation.botID }),
                  !busy.contains(automation.botID), canRun(automation.botID),
                  let date = automation.nextRunAt,
                  let index = state.automations.firstIndex(where: { $0.id == automation.id }) else { continue }
            var updated = state
            let entry = AutomationRun(automationID: automation.id, botID: automation.botID, name: automation.name,
                                      scheduledAt: date, startedAt: now, botName: bot.name,
                                      choice: automation.choice(for: bot), prompt: automation.prompt,
                                      project: automation.project)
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

    func finish(_ runID: String, result: String, outcome: WorkOutcome = .completed) {
        var updated = state
        guard let index = updated.runs.firstIndex(where: { $0.id == runID && $0.finishedAt == nil }) else { return }
        updated.runs[index].finishedAt = Date()
        updated.runs[index].result = result
        updated.runs[index].outcome = outcome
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
