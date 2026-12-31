import Foundation
import SQLite3

struct UsageCall: Sendable {
  let date: Date
  let session: String
  let provider: Provider
  let samples: [UsageSample]
}

extension History {
  private static func usageKey(_ account: Account) -> String {
    digest(account.id + "\u{0}" + (account.link?.subject ?? ""))
  }

  func recordUsage(_ samples: [UsageSample], account: Account, session: String, at date: Date = .now) throws {
    guard !samples.isEmpty else { return }
    let key = Self.usageKey(account)
    let data = try JSONEncoder().encode(samples)
    _ = try query("INSERT INTO usage_call(recorded, account, session, samples) VALUES (?, ?, ?, ?)", [
      .number(date.timeIntervalSince1970), .text(key),
      .text(Self.digest(key + session)), .text(String(decoding: data, as: UTF8.self))
    ]) { _ in }
  }

  func usageCalls(accounts: [Account], since: Date) throws -> [UsageCall] {
    let decoder = JSONDecoder()
    return try accounts.flatMap { account in
      let rows = try query("""
        SELECT recorded, session, samples FROM usage_call WHERE account = ? AND recorded >= ?
        """, [.text(Self.usageKey(account)), .number(since.timeIntervalSince1970)]) {
          (sqlite3_column_double($0, 0), Self.string($0, 1) ?? "", Self.string($0, 2) ?? "")
        }
      return try rows.map { date, session, json in
        UsageCall(date: Date(timeIntervalSince1970: date), session: session, provider: account.provider,
                  samples: try decoder.decode([UsageSample].self, from: Data(json.utf8)))
      }
    }
  }
}
