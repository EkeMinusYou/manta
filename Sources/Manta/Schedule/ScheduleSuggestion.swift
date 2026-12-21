import Foundation

// A suggestion is attached to one answer. It cannot run, select a project or grant access.
struct ScheduleSuggestion: Codable, Hashable {
  let name: String
  let prompt: String
  let startsAt: Date
  let timeZone: String
  let recurrence: Recurrence
  let owner: String?

  struct Proposal: Codable {
    var name: String
    var prompt: String
    var start: String
    var recurrence: String
    var owner: String?
  }

  static func localTime(in zone: TimeZone) -> DateFormatter {
    let format = DateFormatter()
    format.calendar = Calendar(identifier: .gregorian)
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = zone
    format.isLenient = false
    format.dateFormat = "yyyy-MM-dd HH:mm"
    return format
  }

  init?(_ proposal: Proposal, now: Date = Date(), zone: TimeZone = .current) {
    name = proposal.name.trimmingCharacters(in: .whitespacesAndNewlines)
    prompt = proposal.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
    owner = proposal.owner?.trimmingCharacters(in: .whitespacesAndNewlines)
    let format = Self.localTime(in: zone)
    guard !name.isEmpty, name.count <= 140, !prompt.isEmpty, prompt.count <= 32_000,
      let rule = Recurrence(rawValue: proposal.recurrence),
      let date = format.date(from: proposal.start), format.string(from: date) == proposal.start, date > now
    else { return nil }
    recurrence = rule
    startsAt = date
    timeZone = zone.identifier
  }

  func draft(from conversation: String, messageID: String, in bots: [Bot], mainBotID: String)
    -> Automation
  {
    let candidates: [Bot]
    if let owner {
      candidates = bots.filter { $0.name == owner }
    } else {
      candidates = bots.filter { $0.id == conversation }
    }
    let id: String
    if candidates.count == 1, conversation == mainBotID || candidates[0].id == conversation {
      id = candidates[0].id
    } else {
      id = ""
    }
    var proposed = Automation(botID: id, name: name, prompt: prompt, recurrence: recurrence,
                              startsAt: startsAt, timeZone: timeZone)
    proposed.source = ScheduleSource(conversation: conversation, message: messageID)
    return proposed
  }
}

struct ScheduleSource: Codable, Equatable {
  let conversation: String
  let message: String
}
