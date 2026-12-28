import Foundation

// A suggestion is attached to one answer. It cannot run, select a project or grant access.
struct ScheduleSuggestion: Codable, Hashable {
  let name: String
  let prompt: String
  let startsAt: Date
  let timeZone: String
  let recurrence: Recurrence
  let owner: String?
  private var proposedBotID: String?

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
      let rule = Recurrence(rawValue: proposal.recurrence)
    else { return nil }
    recurrence = rule
    if case .cron(let schedule) = rule, proposal.start == "next" {
      var calendar = Calendar(identifier: .gregorian)
      calendar.timeZone = zone
      guard let date = schedule.next(after: now, calendar: calendar) else { return nil }
      startsAt = date
    } else {
      guard let date = format.date(from: proposal.start), format.string(from: date) == proposal.start, date > now
      else { return nil }
      startsAt = date
    }
    timeZone = zone.identifier
  }

  func assigned(from conversation: String, in bots: [Bot], mainBotID: String) -> Self {
    var suggestion = self
    suggestion.proposedBotID = resolveOwner(from: conversation, in: bots, mainBotID: mainBotID)
    return suggestion
  }

  private func resolveOwner(from conversation: String, in bots: [Bot], mainBotID: String) -> String {
    let candidates: [Bot]
    if let owner {
      candidates = bots.filter { $0.name == owner }
    } else {
      candidates = bots.filter { $0.id == conversation }
    }
    guard candidates.count == 1, conversation == mainBotID || candidates[0].id == conversation
    else { return "" }
    return candidates[0].id
  }

  func draft(from conversation: String, messageID: String, in bots: [Bot], mainBotID: String)
    -> Automation
  {
    let candidate = proposedBotID ?? resolveOwner(from: conversation, in: bots, mainBotID: mainBotID)
    let id = bots.contains { $0.id == candidate } ? candidate : ""
    var proposed = Automation(botID: id, name: name, prompt: prompt, recurrence: recurrence,
                              startsAt: startsAt, timeZone: timeZone)
    proposed.source = ScheduleSource(conversation: conversation, message: messageID)
    return proposed
  }
}

struct ScheduleSource: Codable, Hashable {
  let conversation: String
  let message: String
}
