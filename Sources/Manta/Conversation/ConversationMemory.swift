import Foundation

extension Store {
  func refreshMemoryGeneration(_ generation: Int, bot id: String) -> Bool {
    let old = library.memoryGenerations?[id]
    guard old != generation else { return false }
    if library.memoryGenerations == nil { library.memoryGenerations = [:] }
    library.memoryGenerations?[id] = generation
    guard old != nil || generation > 1 else { return false }
    library.sessions[id] = nil
    library.summaries?[id] = nil
    for i in library.jobs.indices where library.jobs[i].botID == id { library.jobs[i].session = nil }
    for (key, goal) in library.goals ?? [:] where (goal.owner ?? key) == id {
      library.goals?[key]?.session = nil
    }
    return true
  }

  func lookupMemory(_ directives: [Directive], turn: Turn, history: History) throws -> Bool {
    guard turn.goalID == nil, turn.searches < 2, var memory = turn.memoryContext,
          let query = directives.first(where: {
            $0.recall != nil || $0.checkSchedules == true || $0.search?.isEmpty == false
          }) else { return false }
    var hits = [Message]()
    let result: String
    if let id = query.recall {
      (result, hits) = try history.recall(id, asOf: query.asOf, context: memory)
    } else if query.checkSchedules == true {
      let rows = scheduler.automations.filter { $0.botID == turn.botID }.map {
        "\($0.name) · \($0.enabled ? ($0.nextRunAt?.formatted() ?? "未定") : "停止中") · \($0.timeZone)"
      }
      result = scheduler.readable ? "Saved schedules (name, next execution):\n" + rows.joined(separator: "\n")
        : "Schedule data unavailable."
    } else if let term = query.search {
      hits = try Array(history.search(term).filter { memory.permits($0) && $0.text != turn.request }.prefix(8))
      result = "Search results for \(term):\n" + hits.map {
        "[\($0.id)] \($0.date.formatted()) \($0.role): \($0.text.prefix(900))"
      }.joined(separator: "\n")
    } else { return false }
    memory.visible.formUnion(hits.map(\.id))
    var next = Turn(botID: turn.botID, jobID: nil, scheduled: turn.scheduled)
    next.control = turn.control
    next.children = turn.childReport ?? []
    next.session = turn.session
    next.images = turn.images
    next.request = turn.request
    next.requestID = turn.requestID
    next.reply = turn.reply
    next.searches = turn.searches + 1
    next.memoryContext = memory
    try converse(next, context: result + "\nAnswer now, citing the supporting message. Say when evidence is missing.")
    return true
  }
}
