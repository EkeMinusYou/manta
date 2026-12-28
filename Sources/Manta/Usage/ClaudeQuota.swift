import Foundation

extension QuotaReader {
  // /usage returns a local command result, not the token counts of a model turn.
  static func claude(_ data: Data, now: Date = Date()) throws -> UsageReading {
    struct Response: Decodable {
      let local_command: String
      let is_error: Bool
      let num_turns: Int
      let result: String
    }
    let failure = MantaError("Claude Code の使用枠を取得できません。CLI のログインと /usage の表示を確認してください。")
    guard let response = try? JSONDecoder().decode(Response.self, from: data),
      response.local_command == "usage", !response.is_error, response.num_turns == 0
    else { throw failure }

    var windows: [UsageWindow] = []
    for line in response.result.components(separatedBy: .newlines) {
      let text = line.trimmingCharacters(in: .whitespaces)
      guard let match = text.wholeMatch(of: #/([^:]+):\s*([0-9]+(?:\.[0-9]+)?)% used(?:\s*·\s*resets (.+))?/#),
        let percent = Double(match.2), (0...100).contains(percent)
      else { continue }
      let key: String
      var group: String?
      switch match.1.lowercased() {
      case "current session": key = "five_hour"
      case "current week", "current week (all models)": key = "seven_day"
      case "current week (sonnet only)", "current week (sonnet)": key = "seven_day_sonnet"; group = "Sonnet"
      case "current week (opus only)", "current week (opus)": key = "seven_day_opus"; group = "Opus"
      case "current week (fable only)", "current week (fable)": key = "seven_day_fable"; group = "Fable"
      default: continue
      }
      let id = "claude/" + key
      guard !windows.contains(where: { $0.id == id }) else { throw failure }
      windows.append(UsageWindow(
        id: id, label: key == "five_hour" ? "5時間" : "週間", group: group, usedPercent: percent,
        resetsAt: match.3.flatMap { claudeReset(String($0), now: now) }, limited: percent >= 100))
    }
    guard !windows.isEmpty else { throw failure }
    return UsageReading(windows: windows)
  }

  private static func claudeReset(_ text: String, now: Date) -> Date? {
    guard let match = text.wholeMatch(of: #/([A-Za-z]+ [0-9]{1,2})(?:, ([0-9]{4}))? at ([0-9]{1,2}(?::[0-9]{2})?[ap]m) \(UTC\)/#)
    else { return nil }
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    formatter.dateFormat = match.3.contains(":") ? "MMM d yyyy h:mma" : "MMM d yyyy ha"
    let year = match.2.flatMap { Int($0) } ?? formatter.calendar.component(.year, from: now)
    return formatter.date(from: "\(match.1) \(year) \(match.3)")
  }
}
