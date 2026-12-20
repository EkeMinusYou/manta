import Foundation

struct TimelineIndex {
  enum Scope: Hashable {
    case requests(Date?)
    case search(String)

    var term: String {
      if case .search(let value) = self { return value }
      return ""
    }
  }

  enum Entry: Identifiable {
    case request(OutlineEntry)
    case match(Message)

    var id: String {
      switch self {
      case .request(let value): value.id
      case .match(let value): value.id
      }
    }
  }

  let scope: Scope
  private(set) var entries: [Entry] = []
  private(set) var hasMore = true
  private(set) var days: [Date] = []
  var selectedID: String?

  init(scope: Scope, history: History) throws {
    self.scope = scope
    if case .requests = scope { days = try history.outlineDays() }
    try loadNext(history: history)
  }

  mutating func loadNext(history: History) throws {
    guard hasMore else { return }
    let limit = 60
    let page: [Entry]
    switch scope {
    case .requests(let day):
      page = try history.outline(before: entries.last?.id, day: day, limit: limit + 1)
        .map(Entry.request)
    case .search(let term):
      page = try history.search(term, before: entries.last?.id, limit: limit + 1)
        .map(Entry.match)
    }
    hasMore = page.count > limit
    entries.append(contentsOf: page.prefix(limit))
  }
}
