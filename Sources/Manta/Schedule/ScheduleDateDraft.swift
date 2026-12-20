import Foundation

struct ScheduleDateDraft {
  let calendar: Calendar
  private let original: Date
  private(set) var month: Date
  var day: String
  var time: String

  init(date: Date, calendar: Calendar) {
    self.calendar = calendar
    original = date
    month = calendar.dateInterval(of: .month, for: date)?.start ?? date
    day = Self.dayString(date, in: calendar)
    time = String(
      format: "%02d:%02d", calendar.component(.hour, from: date), calendar.component(.minute, from: date))
  }

  private static func dayString(_ date: Date, in calendar: Calendar) -> String {
    String(
      format: "%04d/%02d/%02d", calendar.component(.year, from: date),
      calendar.component(.month, from: date), calendar.component(.day, from: date))
  }

  private func numbers(_ input: String, separator: Character, count: Int) -> [Int]? {
    let parts = input.trimmingCharacters(in: .whitespacesAndNewlines)
      .folding(options: .widthInsensitive, locale: nil)
      .split(separator: separator, omittingEmptySubsequences: false)
    guard parts.count == count, parts.allSatisfy({ $0.allSatisfy(\.isNumber) }) else { return nil }
    let values = parts.compactMap { Int($0) }
    return values.count == count ? values : nil
  }

  var selectedDay: Date? {
    guard let parts = numbers(day, separator: "/", count: 3),
      (1...9999).contains(parts[0]), (1...12).contains(parts[1]), (1...31).contains(parts[2])
    else { return nil }
    let components = DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12)
    guard let date = calendar.date(from: components),
      calendar.date(date, matchesComponents: components)
    else { return nil }
    return date
  }

  var result: Date? {
    guard let selectedDay, let clock = numbers(time, separator: ":", count: 2),
      (0...23).contains(clock[0]), (0...59).contains(clock[1])
    else { return nil }
    var components = calendar.dateComponents([.year, .month, .day], from: selectedDay)
    components.hour = clock[0]
    components.minute = clock[1]
    if calendar.date(original, matchesComponents: components) { return original }
    guard let date = calendar.date(from: components),
      calendar.date(date, matchesComponents: components)
    else { return nil }
    return date
  }

  var monthTitle: String {
    "\(calendar.component(.year, from: month))年\(calendar.component(.month, from: month))月"
  }

  var weekdays: [String] {
    let names = ["日", "月", "火", "水", "木", "金", "土"]
    return names.indices.map { names[($0 + calendar.firstWeekday - 1) % 7] }
  }

  var cells: [Date?] {
    guard let range = calendar.range(of: .day, in: .month, for: month) else { return [] }
    let count = (calendar.component(.weekday, from: month) - calendar.firstWeekday + 7) % 7
    let empty: [Date?] = Array(repeating: nil, count: count)
    return empty + range.map { calendar.date(byAdding: .day, value: $0 - 1, to: month) }
  }

  mutating func browse(_ offset: Int) {
    guard let date = calendar.date(byAdding: .month, value: offset, to: month),
      calendar.component(.era, from: date) == 1, calendar.component(.year, from: date) <= 9999
    else { return }
    month = date
  }

  mutating func showSelection() {
    if let selectedDay, let start = calendar.dateInterval(of: .month, for: selectedDay)?.start {
      month = start
    }
  }

  mutating func choose(_ date: Date) {
    day = Self.dayString(date, in: calendar)
    showSelection()
  }
}
