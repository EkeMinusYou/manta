import Foundation

// Numeric five-field schedules are exchanged with the Bot, never entered in the editor.
struct CronSchedule: Hashable {
  let expression: String
  private let minutes, hours, days, months, weekdays: [Int]
  private let eitherDay: Bool

  init?(_ expression: String) {
    guard expression.utf8.count <= 512 else { return nil }
    let fields = expression.split(separator: " ")
    guard fields.count == 5,
      let minutes = Self.values(fields[0], in: 0...59),
      let hours = Self.values(fields[1], in: 0...23),
      let days = Self.values(fields[2], in: 1...31),
      let months = Self.values(fields[3], in: 1...12),
      let weekdays = Self.values(fields[4], in: 0...7)
    else { return nil }
    self.expression = fields.joined(separator: " ")
    self.minutes = minutes
    self.hours = hours
    self.days = days
    self.months = months
    self.weekdays = Set(weekdays.map { $0 % 7 }).sorted()
    eitherDay = !fields[2].contains("*") && !fields[4].contains("*")
    let lengths = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    guard eitherDay || months.contains(where: { lengths[$0 - 1] >= days[0] }) else { return nil }
  }

  private static func values(_ field: Substring, in bounds: ClosedRange<Int>) -> [Int]? {
    func number(_ token: Substring) -> Int? {
      guard token.utf8.allSatisfy({ (48...57).contains($0) }) else { return nil }
      return Int(token)
    }
    var result = Set<Int>()
    for term in field.split(separator: ",", omittingEmptySubsequences: false) {
      let parts = term.split(separator: "/", omittingEmptySubsequences: false)
      guard parts.count <= 2 else { return nil }
      let step = parts.count == 1 ? 1 : number(parts[1]) ?? 0
      guard (1...bounds.count).contains(step) else { return nil }
      var range = bounds
      if parts[0] != "*" {
        let ends = parts[0].split(separator: "-", omittingEmptySubsequences: false)
        guard ends.count <= 2, let lower = number(ends[0]), bounds.contains(lower) else { return nil }
        let upper = ends.count == 2 ? number(ends[1]) : (parts.count == 2 ? bounds.upperBound : lower)
        guard let upper, bounds.contains(upper), upper >= lower else { return nil }
        range = lower...upper
      }
      result.formUnion(stride(from: range.lowerBound, through: range.upperBound, by: step))
    }
    return result.isEmpty ? nil : result.sorted()
  }

  func next(after date: Date, calendar: Calendar) -> Date? {
    // Advance by local calendar days, skipping nonexistent times and running a repeated time once.
    var day = calendar.startOfDay(for: date)
    // A leap day restricted to a weekday can take up to 40 years across a skipped century.
    for _ in 0..<(366 * 41) {
      let parts = calendar.dateComponents([.month, .day, .weekday], from: day)
      guard let month = parts.month, let dayOfMonth = parts.day, let weekday = parts.weekday else { return nil }
      let matchesDay = days.contains(dayOfMonth)
      let matchesWeek = weekdays.contains(weekday - 1)
      if months.contains(month), eitherDay ? matchesDay || matchesWeek : matchesDay && matchesWeek {
        let start = day <= date ? calendar.dateComponents([.hour, .minute], from: date) : DateComponents()
        for hour in hours where hour >= (start.hour ?? 0) {
          for minute in minutes where hour != start.hour || minute > (start.minute ?? -1) {
            guard let candidate = calendar.date(
              bySettingHour: hour, minute: minute, second: 0, of: day,
              matchingPolicy: .nextTime, repeatedTimePolicy: .first),
              candidate > date, calendar.isDate(candidate, inSameDayAs: day),
              calendar.component(.hour, from: candidate) == hour,
              calendar.component(.minute, from: candidate) == minute else { continue }
            return candidate
          }
        }
      }
      guard let tomorrow = calendar.date(byAdding: .day, value: 1, to: day) else { return nil }
      day = calendar.startOfDay(for: tomorrow)
    }
    return nil
  }

  var title: String {
    func list(_ values: [Int]) -> String { values.map(String.init).joined(separator: "・") }
    let month = months.count == 12 ? "" : list(months) + "月"
    let day = days.count == 31 ? "" : (month.isEmpty ? "毎月" : "") + list(days) + "日"
    let week = weekdays.count == 7 ? "" : weekdays.map { ["日","月","火","水","木","金","土"][$0] }
      .joined(separator: "・") + "曜"
    let dates: String
    if eitherDay && (day.isEmpty || week.isEmpty) {
      dates = month
    } else if !day.isEmpty && !week.isEmpty {
      dates = month + day + (eitherDay ? "または" : "かつ") + week
    } else {
      dates = month + day + (week.isEmpty ? "" : "毎週" + week)
    }
    let time: String
    if hours.count == 24 && minutes.count == 60 {
      time = "毎分"
    } else if hours.count == 24, minutes.count > 1, minutes[0] == 0,
      60 % minutes[1] == 0, minutes == Array(stride(from: 0, to: 60, by: minutes[1])) {
      time = "\(minutes[1])分ごと"
    } else if minutes == [0], hours.count > 1, hours[0] == 0, 24 % hours[1] == 0,
      hours == Array(stride(from: 0, to: 24, by: hours[1])) {
      time = hours.count == 24 ? "毎時00分" : "\(hours[1])時間ごと"
    } else if hours.count == 1 && minutes.count == 1 {
      time = String(format: "%d:%02d", hours[0], minutes[0])
    } else {
      time = (hours.count == 24 ? "毎時" : list(hours) + "時の")
        + (minutes.count == 60 ? "毎分" : list(minutes) + "分")
    }
    if dates.isEmpty { return hours.count == 24 || time.hasSuffix("時間ごと") ? time : "毎日 " + time }
    return dates + " " + time
  }
}
